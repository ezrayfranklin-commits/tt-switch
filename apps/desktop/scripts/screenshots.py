#!/usr/bin/env python3
"""Screenshot every page of the built desktop UI in headless Chrome, backed by the real CLI.

Used when the native Tauri window cannot be captured (for example, the Mac screen is locked).
The page is the production build (apps/desktop/dist). A stand-in for the Tauri IPC answers
`invoke("tt_switch", {args})` by running `node dist/cli/index.js <args> --json`, the same
command the Rust bridge runs, against the isolated demo data from scripts/demo-home.sh.

  apps/desktop/scripts/demo-home.sh /tmp/as-demo
  (cd apps/desktop && npm run build)
  python3 apps/desktop/scripts/screenshots.py /tmp/as-demo docs/screenshots

Walkthrough mode starts from an empty data dir (no providers) and clicks through the phase 2 first-run
flow with no terminal: add a preset, type a fake key, enable a per-call cap, test the connection, import
the MCP servers already in Claude Code and install into Claude Code. All writes stay in <empty dir>.
Afterwards it checks that the fake key never shows up in any IPC response or in the page text.

  python3 apps/desktop/scripts/screenshots.py --walkthrough "$(mktemp -d)" docs/design/assets

Phase 3 mode adds Mock, Treg and Monid (no keys) to an empty data dir, then clicks through the tools page:
switch a tool off, open the drawer, run a free tool, see the paid tool's disabled trial button, and on the
comparison tab fill in a missing key and allow paid calls from the row, watching the status change in place.
The trial run goes through `call --free-only` only. Same key leak check as above.

  python3 apps/desktop/scripts/screenshots.py --phase3 "$(mktemp -d)" docs/design/assets

Phase 4 mode builds the demo data (demo-home.sh) plus Treg with a fake key, adds a few older demo log rows so
the chart has several days, then clicks through settings and logs: reorder providers under manual order and
check `route` follows it, export the config to the temp Downloads folder (must not contain the fake key),
import an edited copy with the diff preview (must create a backup), and open the logs overview, cost chart,
filters and the details sheet of a blocked call. Same key leak check as above.

  python3 apps/desktop/scripts/screenshots.py --phase4 "$(mktemp -d)" docs/design/assets

CC Switch style mode (2026-12-10 redesign) starts from an empty data dir: shoots the empty state, picks Treg there,
types a fake key on the full-page add form, saves (free connection test), adds Monid, o11 and Mock with fake keys
from the CLI, then shoots the card list, a hovered card with its actions, and the edit page where the saved key is
only shown by its last digits. Finally it puts CC Switch's main-zh.png and our list side by side. Same leak check.

  python3 apps/desktop/scripts/screenshots.py --ccstyle "$(mktemp -d)" docs/design/assets

Custom mode (item 69) starts from an empty data dir and adds a 其他供应商 the way a user would: the empty state's
「添加其他」 card, then the orange + (both open the custom form), an HTTP address and a fake key (hidden), 高级设置
opened, save. It then checks on disk that config.json has no key and secrets.json holds the Authorization header
with mode 0600, and shoots the edit page where the key shows only as its masked tail. Same leak check as above.

  python3 apps/desktop/scripts/screenshots.py --custom "$(mktemp -d)" docs/design/assets

Simple mode (2026-12-11 simplification) runs once per theme (light, dark) from an empty data dir with Claude Code
and Codex config dirs present and Pi missing: the empty state with the client capsules, the Treg add page (key first,
the rest under 更多设置), the 其他 add page (address, optional key, 免费 / 付费), a one-click Codex connect from its
capsule, then cards with the 缺 Key / 需确认计费 / 未开付费 badges, the summary line and the closing hint, the Codex
popover, the simplified settings page and the tools page. Saves simple-*.png and simple-*-dark.png. Same leak check.

  python3 apps/desktop/scripts/screenshots.py --simple "$(mktemp -d)" docs/design/assets

I18n mode (item 77) runs the same flow once per UI language (zh, en) from an empty data dir, with the language
picked in localStorage like the Settings picker does: the empty home, the Treg and 其他 add pages, cards with Mock,
Treg, Monid and o11, the tools page, logs after a free and a blocked call, and Settings with the language picker
open. UI text is looked up in src/i18n/locales/<lang>.json, so the clicks work in either language. On every shot it
lists text that is clipped or runs off the 1280x820 window. Saves i18n-<lang>-*.png. Same leak check.

  python3 apps/desktop/scripts/screenshots.py --i18n "$(mktemp -d)" docs/design/assets

English README mode (item 80) shoots the English UI for README.md: home with Treg, Monid, o11 and ToolRouter and all three
clients connected, the Treg add page, the price comparison and logs & spend. Keys are fake, so the bridge answers
`provider balance` / `provider test` with made-up balances and fills in the comparison rows the fake keys cannot
reach (illustrative prices). Each shot gets a light macOS-style window frame and is saved at README size as
en-NN-*.png.

  python3 apps/desktop/scripts/screenshots.py --en-readme "$(mktemp -d)" docs/screenshots

Needs Python Playwright and a local Chrome (channel="chrome", throwaway profile).
"""

import http.server
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[3]
DIST = ROOT / "apps/desktop/dist"
CLI = ROOT / "dist/cli/index.js"
# Same first-argument allowlist idea as src-tauri/src/bridge.rs (read-only pages need only these).
# `restore` is here only for the backup list in the restore dialog; the script never clicks restore.
ALLOWED = {"provider", "clients", "restore", "search", "capabilities", "route", "strategy", "budget", "logs"}
# Writes used by the walkthrough; they only touch the temp dir passed on the command line.
WALK_ALLOWED = ALLOWED | {"import", "install"}
STDIN_ALLOWED = {("provider", "add"), ("provider", "set"), ("config", "import")}

mode = sys.argv[1] if sys.argv[1] in ("--walkthrough", "--phase3", "--phase4", "--ccstyle", "--custom", "--simple", "--i18n", "--en-readme") else None
walk = mode is not None
if walk:
    sys.argv.pop(1)
    allowed = WALK_ALLOWED | {"describe", "call", "config"}
else:
    allowed = ALLOWED
demo, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
# Every IPC reply, for the walkthrough's key leak check.
replies: list[str] = []
# Every CLI argument list the page asked for (the key must only ever travel on stdin).
argvs: list[str] = []
# Optional stand-in replies (argv -> JSON text or None), used by --en-readme for data a fake key cannot fetch.
fake_reply = None
# Every config location points into the demo dir; the real ~/.claude.json, ~/.codex and ~/.pi are never read.
env = {**os.environ, "HOME": str(demo / "home"), "TT_SWITCH_HOME": str(demo / "as"), "CLAUDE_CONFIG_DIR": str(demo / "claude"),
       "CODEX_HOME": str(demo / "codex"), "PI_CODING_AGENT_DIR": str(demo / "pi-agent")}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(DIST), **kw)

    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        cmd, args = body.get("cmd"), body.get("args") or {}
        if cmd == "bridge_info":
            res = {"node": "node", "cli": str(CLI), "cli_exists": CLI.exists(),
                   "data_dir": env["TT_SWITCH_HOME"], "claude_config_dir": env["CLAUDE_CONFIG_DIR"]}
            return self.reply(200, json.dumps(res))
        if cmd == "save_config_export":
            # Same as the Rust command: `config export` written to ~/Downloads/<name> (here the demo HOME).
            name = args.get("name", "")
            if not name.startswith("tt-switch-config-") or "/" in name:
                return self.reply(400, json.dumps("bad name"))
            p = subprocess.run(["node", str(CLI), "config", "export"], env=env, capture_output=True, text=True, timeout=60)
            replies.append(p.stdout + p.stderr)
            dest = demo / "home/Downloads" / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(p.stdout)
            return self.reply(200, json.dumps(str(dest)))
        argv = args.get("args", [])
        argvs.append(json.dumps(argv))
        stdin = None
        if cmd == "tt_switch_stdin" and walk and tuple(argv[:2]) in STDIN_ALLOWED:
            stdin = args.get("stdin", "")
        elif cmd != "tt_switch" or not argv or argv[0] not in allowed or any("stdin" in a for a in argv):
            return self.reply(400, json.dumps(f"not allowed: {argv}"))
        elif argv[0] == "call" and "--free-only" not in argv:
            return self.reply(400, json.dumps(f"not allowed: {argv}"))
        if fake_reply:
            faked = fake_reply(argv)
            if faked is not None:
                replies.append(faked)
                return self.reply(200, json.dumps(faked))
        p = subprocess.run(["node", str(CLI), *argv, "--json"], env=env, input=stdin, capture_output=True, text=True, timeout=60)
        replies.append(p.stdout + p.stderr)
        if p.returncode == 0 or p.stdout.strip().startswith(("{", "[")):
            return self.reply(200, json.dumps(p.stdout))
        return self.reply(500, json.dumps(p.stderr.strip() or f"exit {p.returncode}"))

    def reply(self, code, text):
        data = text.encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


IPC = """
window.isTauri = true;
window.__TAURI_INTERNALS__ = {
  invoke: async (cmd, args) => {
    const r = await fetch("/__ipc", { method: "POST", body: JSON.stringify({ cmd, args }) });
    const v = await r.json();
    if (!r.ok) throw v;
    return v;
  },
  transformCallback: () => 0,
};
"""

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_address[1]}/"
out.mkdir(parents=True, exist_ok=True)

SHOTS = [
    ("01-providers", "providers", None),
    ("02-tools-compare", "tools", None),
    ("03-tools-search", "tools", "search"),
    ("04-clients", "clients", None),
    ("08-clients-restore", "clients", "restore"),
    ("05-logs-spend", "logs", None),
    ("06-settings", "settings", None),
    ("07-command-palette", "providers", "palette"),
]

FAKE_KEY = "efa-fake-key-LEAKCHECK-0000-7f2a"


def walkthrough(browser):
    """Phase 2 first run, clicked through in the UI. Saves phase2-*.png and fails on a key leak."""
    for d in ("home", "claude", "codex", "pi-agent"):
        (demo / d).mkdir(parents=True, exist_ok=True)
    # Two MCP servers the user already has in Claude Code (fake, never started), plus a fake env value.
    (demo / "claude/.claude.json").write_text(json.dumps({"mcpServers": {
        "fs": {"type": "stdio", "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]},
        "web": {"type": "http", "url": "http://127.0.0.1:9/mcp"},
    }}, indent=2))
    ctx = browser.new_context(viewport={"width": 1280, "height": 860}, device_scale_factor=2, color_scheme="light")
    ctx.add_init_script(IPC)
    ctx.add_init_script("localStorage.setItem('theme', 'light')")
    page = ctx.new_page()
    page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))

    def shot(name):
        page.wait_for_timeout(900)
        path = out / f"phase2-{name}.png"
        page.screenshot(path=str(path))
        print(path)

    page.goto(f"{base}#providers")
    page.get_by_text("还没有添加任何工具供应商").wait_for()
    shot("01-empty")

    # 1. Pick a preset, type a fake key (masked), enable a per-call cap of $0.05.
    #    Since the CC Switch style redesign this is a full page, not a dialog.
    page.get_by_role("button", name="Monid", exact=True).click()
    page.get_by_role("heading", name="添加供应商").wait_for()
    key = page.get_by_role("textbox", name="API Key")
    key.fill(FAKE_KEY)
    assert key.get_attribute("type") == "password"
    # Since the 2026-12-11 simplification the paid switch sits under 更多设置.
    page.get_by_role("button", name="更多设置（可选）").click()
    page.get_by_role("switch", name="允许付费调用").click()
    page.get_by_role("button", name="$0.05").click()
    shot("02-add-dialog")
    # 2. Save: the app tests the connection right away (free; the fake key is rejected).
    page.get_by_role("button", name="添加", exact=True).click()
    page.get_by_role("list", name="供应商列表").wait_for()
    page.get_by_text("Key 无效").or_(page.get_by_text("连不上")).first.wait_for(timeout=30000)
    shot("03-tested")

    # 3. Import the MCP servers already in Claude Code.
    page.get_by_role("button", name="添加供应商").click()
    page.get_by_role("button", name="导入已有 MCP").click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_role("checkbox", name="web").wait_for()
    shot("04-import")
    dialog.get_by_role("button", name="导入 2 个").click()
    dialog.wait_for(state="hidden")
    page.get_by_text("fs", exact=True).first.wait_for()

    # 4. One-click install into the temp Claude Code config, from the clients page.
    page.goto(f"{base}#clients")
    page.get_by_role("button", name="安装到 Claude Code").click()
    page.get_by_role("button", name="安装", exact=True).click()
    page.get_by_text("已安装").first.wait_for()
    shot("05-clients")

    page.goto(f"{base}#providers")
    page.reload()
    page.get_by_text("Monid", exact=True).first.wait_for()
    page.wait_for_load_state("networkidle")
    shot("06-providers")

    text = page.content()
    ctx.close()
    leaks = [r for r in replies if FAKE_KEY in r] + (["page"] if FAKE_KEY in text else [])
    installed = json.loads((demo / "claude/.claude.json").read_text())["mcpServers"]
    print(f"IPC replies checked: {len(replies)}; leaks: {len(leaks)}; claude servers: {sorted(installed)}")
    if leaks:
        sys.exit("fake key leaked")


def cli(*argv, stdin=None):
    return subprocess.run(["node", str(CLI), *argv, "--json"], env=env, input=stdin, capture_output=True, text=True, timeout=60, check=True).stdout


def phase3(browser):
    """Phase 3 tools page, clicked through in the UI. Saves phase3-*.png and fails on a key leak."""
    for d in ("home", "claude", "codex", "pi-agent"):
        (demo / d).mkdir(parents=True, exist_ok=True)
    cli("init", "--no-import")  # adds the offline Mock provider
    cli("provider", "add", "treg")
    cli("provider", "add", "monid")
    ctx = browser.new_context(viewport={"width": 1280, "height": 860}, device_scale_factor=2, color_scheme="light")
    ctx.add_init_script(IPC)
    ctx.add_init_script("localStorage.setItem('theme', 'light')")
    ctx.add_init_script("localStorage.setItem('tt-switch.guide.dismissed', '1')")
    page = ctx.new_page()
    page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))

    def shot(name):
        page.wait_for_timeout(900)
        path = out / f"phase3-{name}.png"
        page.screenshot(path=str(path))
        print(path)

    page.goto(f"{base}#tools")
    page.get_by_text("mock/weather.lookup").wait_for()
    shot("01-browse")

    # Switch echo off from its row; the toast offers an undo, show-disabled brings the row back.
    page.get_by_role("switch", name="开关 mock/echo").click()
    page.get_by_text("已关闭 mock/echo").wait_for()
    page.get_by_role("button", name="显示已关闭").click()
    page.get_by_text("mock/image.generate").wait_for()
    shot("02-switch-off")
    page.get_by_role("button", name="显示已关闭").click()

    # Drawer: parameters and a free trial run.
    page.get_by_role("row", name="查看 mock/weather.lookup").click()
    sheet = page.get_by_role("dialog")
    sheet.get_by_role("columnheader", name="字段名").wait_for()
    sheet.get_by_label("city").fill("Hangzhou")
    sheet.get_by_role("button", name="试运行").click()
    sheet.get_by_test_id("trial-result").wait_for()
    shot("03-sheet-trial")
    page.keyboard.press("Escape")
    sheet.wait_for(state="hidden")

    # Paid tool: the trial button is disabled with a reason.
    page.get_by_role("button", name="显示已关闭").click()
    page.get_by_role("row", name="查看 mock/image.generate").click()
    sheet = page.get_by_role("dialog")
    sheet.get_by_test_id("trial-blocked").wait_for()
    shot("04-sheet-paid")
    page.keyboard.press("Escape")
    sheet.wait_for(state="hidden")

    # Comparison: Reddit search, both candidates lack a key.
    page.get_by_role("tab", name="同一件事谁家便宜").click()
    page.get_by_test_id("status-treg").wait_for()
    assert page.get_by_test_id("status-treg").inner_text() == "缺 Key"
    shot("05-compare-needs-key")

    def row(provider):
        return page.get_by_role("row").filter(has=page.get_by_test_id(f"status-{provider}"))

    row("treg").get_by_role("button", name="去填 Key").click()
    dialog = page.get_by_role("dialog")
    key = dialog.get_by_label("API Key")
    key.fill(FAKE_KEY)
    assert key.get_attribute("type") == "password"
    shot("06-fill-key")
    dialog.get_by_role("button", name="保存并重新比价").click()
    dialog.wait_for(state="hidden")
    page.get_by_test_id("status-treg").filter(has_text="未开付费").wait_for(timeout=30000)
    assert page.url.endswith("#tools")
    shot("07-key-saved")

    row("treg").get_by_role("button", name="开启付费授权").click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_role("button", name="$0.01").click()
    dialog.get_by_role("button", name="开启并重新比价").click()
    dialog.wait_for(state="hidden")
    page.get_by_test_id("status-treg").filter(has_text="可调用").wait_for(timeout=30000)
    shot("08-paid-on")

    page.get_by_role("tab", name="已关闭 (1)").click()
    page.get_by_text("mock/echo").wait_for()
    shot("09-disabled")
    page.get_by_role("button", name="全部恢复").click()
    page.get_by_text("没有关闭的工具").wait_for()

    text = page.content()
    ctx.close()
    leaks = [r for r in replies if FAKE_KEY in r] + (["page"] if FAKE_KEY in text else [])
    logs = json.loads(cli("logs", "--limit", "50"))
    paid = [l for l in logs if (l.get("costUsd") or l.get("cost_usd") or 0) > 0]
    print(f"IPC replies checked: {len(replies)}; leaks: {len(leaks)}; calls logged: {len(logs)}; with cost: {len(paid)}")
    if leaks or paid:
        sys.exit("fake key leaked or a trial run cost money")


def phase4(browser):
    """Phase 4 settings and logs, clicked through in the UI. Saves phase4-*.png; fails on a key leak or a wrong order."""
    subprocess.run([str(ROOT / "apps/desktop/scripts/demo-home.sh"), str(demo)], check=True, capture_output=True)
    cli("provider", "add", "treg")
    cli("provider", "set", "treg", "--key-stdin", stdin=FAKE_KEY)
    # Blocked capability call: Treg has a (fake) key but paid calls are off, so nothing is sent.
    subprocess.run(["node", str(CLI), "call", "reddit.search", "--args", '{"query":"mcp"}', "--json"], env=env, capture_output=True, timeout=60)
    # Older demo rows so the chart shows several days of this month (UTC). Marked as demo data in args.
    import datetime
    import sqlite3
    now = datetime.datetime.now(datetime.timezone.utc)
    db = sqlite3.connect(demo / "as/tt-switch.db")
    rows = []
    for back, (ok, err, blk, cost) in enumerate([(3, 0, 1, 0.04), (5, 1, 0, 0.08), (2, 0, 2, 0), (4, 1, 1, 0.12), (6, 0, 0, 0.04)], start=1):
        day = now - datetime.timedelta(days=back)
        if day.month != now.month:
            break
        ts = day.replace(hour=9).isoformat().replace("+00:00", "Z")
        for i in range(ok):
            paid = cost if i == 0 else 0
            rows.append((ts, "mock-paid" if paid else "mock", "image.generate" if paid else "weather.lookup", "ok", None, paid, "manual", 8, '{"demo":true}', None, 1, None))
        rows += [(ts, "mock", "echo", "error", "demo error", None, None, 3, '{"demo":true}', None, None, None)] * err
        rows += [(ts, "mock", "image.generate", "blocked", "demo block", None, None, None, '{"demo":true}', None, None, "paid_not_authorized")] * blk
    # The log lists rows by id, so the older demo rows go in first and today's real rows after them.
    cols = "ts, provider, tool, status, reason, cost_usd, cost_source, duration_ms, args, request_id, attempt, code"
    recent = db.execute(f"SELECT {cols} FROM calls ORDER BY id").fetchall()
    db.execute("DELETE FROM calls")
    db.executemany(f"INSERT INTO calls ({cols}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", rows + recent)
    db.commit()
    db.close()

    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=2, color_scheme="light")
    ctx.add_init_script(IPC)
    ctx.add_init_script("localStorage.setItem('theme', 'light')")
    ctx.add_init_script("localStorage.setItem('tt-switch.guide.dismissed', '1')")
    page = ctx.new_page()
    page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))

    def shot(name):
        page.wait_for_timeout(1500)
        path = out / f"phase4-{name}.png"
        page.screenshot(path=str(path))
        print(path)

    # Settings: manual order with Mock (paid allowed) first, 5 attempts. Since the 2026-12-11 simplification the order is
    # dragged on the home page (stood in for here by the CLI), and settings only picks the strategy; attempts sit under 高级设置.
    cli("strategy", "--order=mock-paid")
    page.goto(f"{base}#settings")
    page.get_by_role("note", name="供应商顺序").wait_for()
    page.get_by_role("radio", name="手动顺序").click()
    page.get_by_role("button", name="展开").click()
    page.get_by_label("一次调用最多尝试").click()
    page.get_by_role("option", name="5 个供应商").click()
    page.get_by_text("一次调用最多尝试 5 个供应商").first.wait_for()
    shot("01-settings-order")
    page.get_by_role("button", name="保存路由策略").click()
    page.get_by_text("路由策略已保存").first.wait_for()
    route = json.loads(cli("route", "demo.lookup"))
    chosen = route["chosen"].split("/")[0]
    print(f"route demo.lookup chose {chosen}; order {route['order']}")
    if chosen != "mock-paid":
        sys.exit(f"route did not follow the saved order: {chosen}")

    # Export: the file lands in the temp Downloads folder, without the fake key.
    page.get_by_role("button", name="导出配置").click()
    page.get_by_text("配置已导出").wait_for()
    shot("02-settings-exported")
    exported = next((demo / "home/Downloads").glob("tt-switch-config-*.json"))
    text = exported.read_text()
    if FAKE_KEY in text or "efa-fake" in text:
        sys.exit("exported config contains the fake key")

    # Import an edited copy: Monid removed is not possible here, so drop Mock (paid allowed) and change the budget.
    cfg = json.loads(text)
    cfg["providers"] = [p for p in cfg["providers"] if p["id"] != "mock-paid"]
    cfg["budget"] = {"maxTotalUsd": 3, "window": "month"}
    edited = demo / "home/Downloads/edited-config.json"
    edited.write_text(json.dumps(cfg, indent=2))
    page.get_by_label("选择配置文件").set_input_files(str(edited))
    page.get_by_text("替换当前配置？").wait_for()
    shot("03-settings-import-preview")
    page.get_by_role("button", name="导入", exact=True).click()
    page.get_by_text("配置已导入").wait_for()
    backups = list((demo / "as/backups").glob("config.json.*"))
    print(f"backups after import: {len(backups)}")
    if not backups:
        sys.exit("import did not create a backup")
    page.get_by_role("button", name="清空所有上限").click()
    page.get_by_role("alertdialog").wait_for()
    shot("04-settings-clear-confirm")
    page.keyboard.press("Escape")
    # 高级设置 was opened above for the attempts field (page state survives the import).
    if page.get_by_role("button", name="展开").count():
        page.get_by_role("button", name="展开").click()
    page.get_by_role("button", name="在访达中打开数据目录").scroll_into_view_if_needed()
    shot("05-settings-diagnostics")

    # Logs: overview, chart, filters, details sheet.
    page.goto(f"{base}#logs")
    page.reload()
    page.get_by_text("各供应商花费").wait_for()
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(1500)  # NumberTicker
    shot("06-logs-overview")
    page.get_by_role("radio", name="按每日花费（USD）").click()
    shot("07-logs-cost-chart")
    page.get_by_role("combobox", name="按结果筛选").click()
    page.get_by_role("option", name="已拦截").click()
    page.get_by_label("搜索日志").fill("treg")
    page.get_by_role("row", name="查看 treg/").first.wait_for()
    shot("08-logs-filtered")
    page.get_by_role("row", name="查看 treg/").first.click()
    sheet = page.get_by_role("dialog")
    sheet.get_by_text("调用详情").wait_for()
    shot("09-logs-sheet-blocked")

    text = page.content()
    ctx.close()
    leaks = [r for r in replies if FAKE_KEY in r] + (["page"] if FAKE_KEY in text else [])
    print(f"IPC replies checked: {len(replies)}; leaks: {len(leaks)}")
    if leaks:
        sys.exit("fake key leaked")


def ccstyle(browser):
    """CC Switch style list, empty state, add and edit pages. Saves ccstyle-*.png and the comparison; fails on a key leak."""
    for d in ("home", "claude", "codex", "pi-agent"):
        (demo / d).mkdir(parents=True, exist_ok=True)
    ctx = browser.new_context(viewport={"width": 1280, "height": 820}, device_scale_factor=2, color_scheme="light")
    ctx.add_init_script(IPC)
    ctx.add_init_script("localStorage.setItem('theme', 'light')")
    ctx.add_init_script("localStorage.setItem('tt-switch.guide.dismissed', '1')")
    page = ctx.new_page()
    page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))

    def shot(name):
        page.wait_for_timeout(1200)
        path = out / f"ccstyle-{name}.png"
        page.screenshot(path=str(path))
        print(path)
        return path

    page.goto(f"{base}#providers")
    page.get_by_text("还没有添加任何工具供应商").wait_for()
    shot("02-empty")

    # Empty state → Treg card → add page with Treg selected and the key field focused.
    page.get_by_role("button", name="Treg", exact=True).click()
    page.get_by_role("heading", name="添加供应商").wait_for()
    assert page.get_by_role("radio", name="Treg").get_attribute("aria-checked") == "true"
    key = page.get_by_role("textbox", name="API Key")
    key.fill(FAKE_KEY)
    assert key.get_attribute("type") == "password"
    page.get_by_role("button", name="更多设置（可选）").click()
    page.get_by_label("备注").fill("个人账号")
    shot("03-add-treg")
    page.get_by_role("button", name="添加", exact=True).click()
    page.get_by_role("list", name="供应商列表").wait_for()
    page.get_by_test_id("provider-card-treg").wait_for()

    # More providers from the CLI (fake keys over stdin, as the app does). Mock is added only here, by hand.
    cli("provider", "add", "monid", "--key-stdin", "--notes=团队共用", stdin=FAKE_KEY)
    cli("provider", "add", "o11", "--key-stdin", stdin=FAKE_KEY)
    cli("provider", "add", "mock")
    cli("provider", "set", "mock", "--disable")
    page.reload()
    for pid in ("treg", "monid", "o11", "mock"):
        page.get_by_test_id(f"provider-card-{pid}").wait_for()
    page.wait_for_load_state("networkidle")
    page.mouse.move(5, 5)
    main = shot("01-list")

    page.get_by_test_id("provider-card-monid").hover()
    page.get_by_role("button", name="Monid 更多操作").wait_for()
    page.get_by_role("button", name="Monid 更多操作").click()
    page.get_by_role("menuitem", name="复制供应商").wait_for()
    shot("05-hover-actions")
    page.keyboard.press("Escape")

    page.get_by_test_id("provider-card-monid").get_by_text("Monid", exact=True).click()
    page.get_by_role("heading", name="编辑 Monid").wait_for()
    placeholder = page.get_by_role("textbox", name="API Key").get_attribute("placeholder") or ""
    assert page.get_by_role("textbox", name="API Key").input_value() == ""
    assert placeholder.startswith("已保存（") and FAKE_KEY[-4:] in placeholder, placeholder
    shot("04-edit-masked-key")

    text = page.content()
    # Same window size as CC Switch's main-zh.png (935x626 at 2x) for the side-by-side.
    page.get_by_role("button", name="返回").first.click()
    page.get_by_test_id("provider-card-mock").wait_for()
    page.set_viewport_size({"width": 935, "height": 626})
    page.mouse.move(5, 5)
    page.wait_for_timeout(800)
    main = out / "ccstyle-compare-ours.png"
    page.screenshot(path=str(main))
    ctx.close()

    # Side by side: CC Switch on the left, ours on the right, same height, with captions.
    from PIL import Image, ImageDraw, ImageFont
    left = Image.open(ROOT / "references/cc-switch/assets/screenshots/main-zh.png").convert("RGB")
    right = Image.open(main).convert("RGB")
    h = 1252
    left = left.resize((round(left.width * h / left.height), h))
    right = right.resize((round(right.width * h / right.height), h))
    pad, cap = 40, 90
    canvas = Image.new("RGB", (left.width + right.width + pad * 3, h + cap + pad), "white")
    canvas.paste(left, (pad, cap))
    canvas.paste(right, (left.width + pad * 2, cap))
    draw = ImageDraw.Draw(canvas)
    font = None
    for f in ("/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/STHeiti Medium.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc"):
        try:
            font = ImageFont.truetype(f, 40)
            break
        except OSError:
            pass
    draw.text((pad, 24), "CC Switch（参考，main-zh.png）", fill="black", font=font)
    draw.text((left.width + pad * 2, 24), "TT Switch（本次改版）", fill="black", font=font)
    path = out / "ccstyle-compare.png"
    canvas.save(path)
    print(path)

    leaks = [r for r in replies if FAKE_KEY in r] + (["page"] if FAKE_KEY in text else [])
    print(f"IPC replies checked: {len(replies)}; leaks: {len(leaks)}")
    if leaks:
        sys.exit("fake key leaked")


def custom(browser):
    """其他供应商 from the empty state and the +, with a fake key. Saves custom-*.png; fails on a leak or a bad secrets file."""
    for d in ("home", "claude", "codex", "pi-agent"):
        (demo / d).mkdir(parents=True, exist_ok=True)
    ctx = browser.new_context(viewport={"width": 1280, "height": 1000}, device_scale_factor=2, color_scheme="light")
    ctx.add_init_script(IPC)
    ctx.add_init_script("localStorage.setItem('theme', 'light')")
    ctx.add_init_script("localStorage.setItem('tt-switch.guide.dismissed', '1')")
    page = ctx.new_page()
    page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))

    def shot(name, full=False):
        page.wait_for_timeout(1000)
        path = out / f"custom-{name}.png"
        page.screenshot(path=str(path), full_page=full)
        print(path)

    page.goto(f"{base}#providers")
    page.get_by_text("还没有添加任何工具供应商").wait_for()
    page.get_by_role("button", name="添加其他").wait_for()
    assert "填地址和 Key" in page.get_by_role("button", name="添加其他").inner_text()
    shot("01-empty")

    # The empty state's card opens the custom form ...
    page.get_by_role("button", name="添加其他").click()
    page.get_by_role("heading", name="添加供应商").wait_for()
    assert page.get_by_role("radio", name="其他供应商").get_attribute("aria-checked") == "true"
    page.get_by_role("button", name="取消").click()
    # ... and so does the orange + in the top bar.
    page.get_by_role("button", name="添加供应商").click()
    page.get_by_role("heading", name="添加供应商").wait_for()
    assert page.get_by_role("radio", name="其他供应商").get_attribute("aria-checked") == "true"
    assert page.get_by_label("地址").get_attribute("placeholder") == "https://example.com/mcp"
    page.mouse.move(5, 5)
    shot("02-add-from-plus")

    # Address (a closed local port, so nothing goes on the network), a fake key (hidden), free billing.
    # Name, website and notes sit under 更多设置 since the 2026-12-11 simplification.
    page.get_by_role("button", name="更多设置（可选）").click()
    page.get_by_label("供应商名称").fill("示例工具平台")
    page.get_by_label("地址").fill("http://127.0.0.1:9/mcp")
    key = page.get_by_role("textbox", name="API Key")
    key.fill(FAKE_KEY)
    assert key.get_attribute("type") == "password"
    assert page.get_by_role("radio", name="免费 / 自带额度").is_checked()
    page.get_by_label("官网链接").fill("https://example.com")
    page.get_by_label("备注").fill("演示用，假 Key")
    shot("03-filled")

    page.get_by_role("radio", name="本地命令").wait_for()
    page.get_by_role("button", name="改请求头名称").click()
    page.get_by_label("请求头名称", exact=True).wait_for()
    page.get_by_role("button", name="添加请求头").scroll_into_view_if_needed()
    shot("04-advanced")
    page.get_by_role("button", name="改请求头名称").click()

    page.get_by_role("button", name="添加", exact=True).click()
    page.get_by_role("list", name="供应商列表").wait_for()
    page.get_by_text("示例工具平台").first.wait_for()

    # On disk: the key is only in secrets.json (0600), as an Authorization: Bearer header.
    cfg_text = (demo / "as/config.json").read_text()
    secrets_path = demo / "as/secrets.json"
    secrets = json.loads(secrets_path.read_text())
    mode_bits = oct(secrets_path.stat().st_mode & 0o777)
    provider = next(p for p in json.loads(cfg_text)["providers"] if p["name"] == "示例工具平台")
    bundle = secrets.get(provider.get("upstreamSecretsKey", ""), {})
    if provider["id"] != "127-0-0-1":
        sys.exit(f"unexpected id {provider['id']}: a Chinese name should fall back to the address's host")
    print(f"provider {provider['id']}: transport {provider.get('transport')}; secrets.json {mode_bits}; headers {sorted(bundle.get('headers', {}))}")
    if FAKE_KEY in cfg_text or mode_bits != "0o600" or bundle.get("headers", {}).get("Authorization") != f"Bearer {FAKE_KEY}":
        sys.exit("key in config.json, or secrets.json wrong")

    # The connection test (a closed port, so it fails) shows its result as toasts; hide them so they do not cover the edit page.
    page.get_by_text("连不上").first.wait_for(timeout=30000)
    page.add_style_tag(content="[data-sonner-toaster] { display: none !important; }")

    # Edit page: the saved key shows only as its masked tail.
    page.get_by_test_id(f"provider-card-{provider['id']}").get_by_text("示例工具平台", exact=True).click()
    page.get_by_role("heading", name="编辑 示例工具平台").wait_for()
    key = page.get_by_role("textbox", name="API Key")
    placeholder = key.get_attribute("placeholder") or ""
    assert key.input_value() == ""
    assert placeholder.startswith("已保存") and FAKE_KEY not in placeholder, placeholder
    print(f"edit placeholder: {placeholder}")
    page.mouse.move(5, 5)
    shot("05-edit-masked")

    text = page.content()
    ctx.close()
    leaks = [r for r in replies + argvs if FAKE_KEY in r] + (["page"] if FAKE_KEY in text else [])
    print(f"IPC replies checked: {len(replies)}; CLI argument lists checked: {len(argvs)}; leaks: {len(leaks)}")
    if leaks:
        sys.exit("fake key leaked")


def simple(browser):
    """The simplified home, add pages, capsules, badges and settings, in light and dark. Saves simple-*.png; fails on a key leak."""
    import shutil

    texts = []
    for theme in ("light", "dark"):
        for d in ("as", "home", "claude", "codex", "pi-agent"):
            shutil.rmtree(demo / d, ignore_errors=True)
        # Claude Code and Codex are on this machine (config dirs exist, nothing connected yet); Pi is not.
        for d in ("home", "claude", "codex"):
            (demo / d).mkdir(parents=True, exist_ok=True)
        ctx = browser.new_context(viewport={"width": 1280, "height": 820}, device_scale_factor=2, color_scheme=theme)
        ctx.add_init_script(IPC)
        ctx.add_init_script(f"localStorage.setItem('theme', '{theme}')")
        page = ctx.new_page()
        page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))
        suffix = "-dark" if theme == "dark" else ""

        def shot(name, full=False):
            page.wait_for_timeout(1200)
            path = out / f"simple-{name}{suffix}.png"
            page.screenshot(path=str(path), full_page=full)
            print(path)

        def no_toasts():
            page.add_style_tag(content="[data-sonner-toaster] { display: none !important; }")

        page.goto(f"{base}#providers")
        page.get_by_text("还没有添加任何工具供应商").wait_for()
        group = page.get_by_role("group", name="接入 AI 客户端")
        group.get_by_role("button", name="接入 Codex").wait_for()
        group.get_by_role("button", name="Pi：未检测到").wait_for()
        page.mouse.move(5, 5)
        shot("01-empty-capsules")

        # Treg from the empty state: only the key on the first screen.
        page.get_by_role("button", name="Treg", exact=True).click()
        page.get_by_role("heading", name="添加供应商").wait_for()
        key = page.get_by_role("textbox", name="API Key")
        key.fill(FAKE_KEY)
        assert key.get_attribute("type") == "password"
        assert page.get_by_label("备注").count() == 0
        shot("02-add-treg")
        page.get_by_role("button", name="添加", exact=True).click()
        page.get_by_test_id("provider-card-treg").wait_for()
        # The free connection test fails on the fake key; its toast would cover the next shots.
        no_toasts()

        # 其他 from the orange +: address first, optional key, 免费 / 付费.
        page.get_by_role("button", name="添加供应商").click()
        page.get_by_role("heading", name="添加供应商").wait_for()
        assert page.get_by_role("radio", name="其他供应商").get_attribute("aria-checked") == "true"
        assert page.get_by_role("radio", name="免费 / 自带额度").is_checked()
        page.get_by_label("地址").fill("https://mcp.example.com/mcp")
        page.mouse.move(5, 5)
        shot("03-add-other")
        page.get_by_role("button", name="取消").click()
        page.get_by_role("list", name="供应商列表").wait_for()

        # One click on the Codex capsule connects it (with the usual backup), no dialog.
        group.get_by_role("button", name="接入 Codex").click()
        group.get_by_role("button", name="Codex：已接入").wait_for()

        # More providers from the CLI: Monid works, o11 has no key, an older custom one still has unknown billing.
        cli("provider", "add", "monid", "--key-stdin", stdin=FAKE_KEY)
        cli("provider", "add", "o11")
        cli("provider", "add", "mcp", "--id", "legacy-tools", "--name", "旧的自定义工具", "--url", "http://127.0.0.1:9/mcp", "--billing", "unknown")
        page.reload()
        no_toasts()
        for pid in ("treg", "monid", "o11", "legacy-tools"):
            page.get_by_test_id(f"provider-card-{pid}").wait_for()
        page.get_by_test_id("closing-hint").wait_for()
        page.get_by_test_id("pool-summary").wait_for()
        page.get_by_role("button", name="Treg 未开付费").wait_for()
        page.get_by_role("button", name="旧的自定义工具 需确认计费").wait_for()
        page.get_by_role("button", name="给 o11 填 Key").wait_for()
        page.wait_for_load_state("networkidle")
        page.mouse.move(5, 5)
        shot("04-cards-badges")

        page.get_by_role("group", name="接入 AI 客户端").get_by_role("button", name="Codex：已接入").click()
        page.get_by_role("dialog", name="Codex 接入状态").wait_for()
        shot("05-client-popover")
        page.keyboard.press("Escape")

        page.get_by_role("button", name="设置").first.click()
        page.get_by_role("note", name="供应商顺序").wait_for()
        page.mouse.move(5, 5)
        page.get_by_role("button", name="展开").wait_for()
        shot("06-settings")
        # The folded 高级设置 card at the bottom (the page scrolls inside the shell, so scroll it into view).
        page.get_by_role("button", name="展开").scroll_into_view_if_needed()
        page.mouse.move(5, 5)
        shot("06b-settings-bottom")

        page.get_by_role("button", name="返回").first.click()
        page.get_by_role("button", name="工具与能力").click()
        page.get_by_role("tab", name="全部工具").wait_for()
        page.wait_for_load_state("networkidle")
        page.mouse.move(5, 5)
        shot("07-tools")

        texts.append(page.content())
        ctx.close()

    leaks = [r for r in replies + argvs if FAKE_KEY in r] + [t for t in texts if FAKE_KEY in t]
    print(f"IPC replies checked: {len(replies)}; CLI argument lists checked: {len(argvs)}; leaks: {len(leaks)}")
    if leaks:
        sys.exit("fake key leaked")


LOCALES = ROOT / "apps/desktop/src/i18n/locales"

# Text that is cut off or runs past the window: an element with its own text whose content is wider than its box
# (clipped, ellipsis, or a button / badge that overflows), or that ends right of the viewport.
OVERFLOW_JS = """() => {
  const out = []
  for (const el of document.querySelectorAll("body *")) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (cs.display === "none" || cs.visibility === "hidden" || !r.width || !r.height) continue
    if (el.closest("[data-sonner-toaster], .sr-only, [aria-hidden=true]")) continue
    const text = el.textContent.trim().replace(/\\s+/g, " ").slice(0, 70)
    const boxed = cs.overflowX !== "visible" || cs.textOverflow === "ellipsis" || /^(BUTTON|A)$/.test(el.tagName) || el.dataset.slot === "badge"
    if (boxed && el.scrollWidth > el.clientWidth + 1) out.push(`clipped <${el.tagName.toLowerCase()}> ${text}`)
    if (r.right > window.innerWidth + 1 && r.top < window.innerHeight) out.push(`off-window <${el.tagName.toLowerCase()}> ${text}`)
  }
  return out
}"""


def i18n_mode(browser):
    """Both UI languages through the same screens. Saves i18n-<lang>-*.png; prints clipped text; fails on a key leak."""
    import shutil

    def flat(obj, prefix=""):
        for k, v in obj.items():
            key = f"{prefix}{k}"
            if isinstance(v, dict):
                yield from flat(v, key + ".")
            else:
                yield key, v

    texts, problems = [], {}
    for lang in ("zh", "en"):
        strings = dict(flat(json.loads((LOCALES / f"{lang}.json").read_text())))

        def S(key, **values):
            """The string for a key in this language; plural keys take count=."""
            text = strings.get(key)
            if text is None and "count" in values:
                text = strings.get(f"{key}_{'one' if values['count'] == 1 else 'other'}")
            if text is None:
                raise KeyError(f"{lang}: {key}")
            for k, v in values.items():
                text = text.replace("{{" + k + "}}", str(v))
            return text

        for d in ("as", "home", "claude", "codex", "pi-agent"):
            shutil.rmtree(demo / d, ignore_errors=True)
        for d in ("home", "claude", "codex"):
            (demo / d).mkdir(parents=True, exist_ok=True)
        ctx = browser.new_context(viewport={"width": 1280, "height": 820}, device_scale_factor=2, color_scheme="light",
                                  locale="zh-CN" if lang == "zh" else "en-US")
        ctx.add_init_script(IPC)
        ctx.add_init_script("localStorage.setItem('theme', 'light')")
        ctx.add_init_script(f"localStorage.setItem('tt-switch.language', '{lang}')")
        page = ctx.new_page()
        page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))

        def shot(name):
            page.mouse.move(5, 5)
            page.wait_for_timeout(1200)
            found = page.evaluate(OVERFLOW_JS)
            if found:
                problems[f"{lang}-{name}"] = found
            path = out / f"i18n-{lang}-{name}.png"
            page.screenshot(path=str(path))
            print(path)

        def no_toasts():
            page.add_style_tag(content="[data-sonner-toaster] { display: none !important; }")

        page.goto(f"{base}#providers")
        page.get_by_text(S("providers.empty.title")).wait_for()
        assert page.evaluate("document.documentElement.lang") == ("zh-CN" if lang == "zh" else "en-US")
        shot("01-home-empty")

        page.get_by_role("button", name="Treg", exact=True).click()
        page.get_by_role("heading", name=S("editor.addTitle")).wait_for()
        key = page.get_by_role("textbox", name="API Key")
        key.fill(FAKE_KEY)
        assert key.get_attribute("type") == "password"
        shot("02-add-preset")
        page.get_by_role("button", name=S("common.add"), exact=True).click()
        page.get_by_test_id("provider-card-treg").wait_for()
        no_toasts()

        page.get_by_role("button", name=S("editor.addTitle")).click()
        page.get_by_role("heading", name=S("editor.addTitle")).wait_for()
        page.get_by_label(S("editor.url.label")).fill("https://mcp.example.com/mcp")
        shot("03-add-other")
        page.get_by_role("button", name=S("common.cancel")).click()
        page.get_by_role("list", name=S("providers.listAria")).wait_for()

        cli("init", "--no-import")  # the offline Mock provider
        cli("provider", "add", "monid", "--key-stdin", stdin=FAKE_KEY)
        cli("provider", "add", "o11")
        # One free call through Mock and one blocked paid call, so the logs page has rows.
        cli("call", "mock/weather.lookup", "--args", '{"city":"Hangzhou"}', "--free-only")
        subprocess.run(["node", str(CLI), "call", "mock/image.generate", "--args", '{"prompt":"cat"}', "--json"], env=env, capture_output=True, timeout=60)
        page.reload()
        no_toasts()
        for pid in ("mock", "treg", "monid", "o11"):
            page.get_by_test_id(f"provider-card-{pid}").wait_for()
        page.wait_for_load_state("networkidle")
        shot("04-cards")

        page.goto(f"{base}#tools")
        page.reload()
        no_toasts()
        page.get_by_text("mock/weather.lookup").first.wait_for()
        page.wait_for_load_state("networkidle")
        shot("05-tools")

        page.goto(f"{base}#logs")
        page.reload()
        no_toasts()
        page.get_by_role("heading", name=S("nav.logs.title")).wait_for()
        page.wait_for_load_state("networkidle")
        shot("06-logs")

        page.goto(f"{base}#settings")
        page.reload()
        no_toasts()
        page.get_by_role("note", name=S("settings.strategy.orderAria")).wait_for()
        picker = page.get_by_role("combobox", name=S("settings.language.label"))
        picker.scroll_into_view_if_needed()
        shot("07-settings")
        picker.click()
        page.get_by_role("option", name="English").wait_for()
        page.wait_for_timeout(400)
        path = out / f"i18n-{lang}-08-language-picker.png"
        page.screenshot(path=str(path))
        print(path)
        page.keyboard.press("Escape")

        texts.append(page.content())
        ctx.close()

    for name, found in problems.items():
        print(f"layout {name}:", *found, sep="\n  ")
    print(f"layout: {len(problems)} screen(s) with clipped or off-window text")
    leaks = [r for r in replies + argvs if FAKE_KEY in r] + [t for t in texts if FAKE_KEY in t]
    print(f"IPC replies checked: {len(replies)}; CLI argument lists checked: {len(argvs)}; leaks: {len(leaks)}")
    if leaks:
        sys.exit("fake key leaked")


def frame(src, dest, width=1600):
    """Light macOS-style window around a 2x page shot: title bar, traffic lights, rounded corners, soft shadow."""
    from PIL import Image, ImageDraw, ImageFilter, ImageFont
    page = Image.open(src).convert("RGB")
    s = 2
    bar, radius, margin = 28 * s, 12 * s, 24 * s
    w, h = page.width, page.height + bar
    win = Image.new("RGB", (w, h), "white")
    win.paste(page, (0, bar))
    d = ImageDraw.Draw(win)
    d.rectangle([0, 0, w, bar - 1], fill=(246, 246, 246))
    d.line([0, bar - 1, w, bar - 1], fill=(225, 225, 225), width=s)
    for i, c in enumerate([(255, 95, 87), (254, 188, 46), (40, 200, 64)]):
        cx, cy, r = (20 + i * 20) * s, bar // 2, 6 * s
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=c)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/SFNS.ttf", 13 * s)
    except OSError:
        font = ImageFont.load_default()
    d.text((w // 2, bar // 2), "TT Switch", fill=(80, 80, 80), font=font, anchor="mm")
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius, fill=255)
    canvas = Image.new("RGBA", (w + margin * 2, h + margin * 2), (0, 0, 0, 0))
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([margin, margin + 6 * s, margin + w, margin + h + 6 * s], radius, fill=(0, 0, 0, 70))
    canvas = Image.alpha_composite(canvas, shadow.filter(ImageFilter.GaussianBlur(10 * s)))
    canvas.paste(win, (margin, margin), mask)
    ImageDraw.Draw(canvas).rounded_rectangle([margin, margin, margin + w - 1, margin + h - 1], radius, outline=(210, 210, 210, 255), width=1)
    canvas = canvas.resize((width, round(canvas.height * width / canvas.width)), Image.LANCZOS)
    canvas.save(dest, optimize=True)


def en_readme(browser):
    """English README shots. Saves en-NN-*.png (framed, README size); fails on a key leak or CJK on screen."""
    global fake_reply
    import datetime
    import re
    import sqlite3
    import shutil

    for d in ("as", "home", "claude", "codex", "pi-agent"):
        shutil.rmtree(demo / d, ignore_errors=True)
        (demo / d).mkdir(parents=True, exist_ok=True)
    for p in ("treg", "monid", "o11", "toolrouter"):
        cli("provider", "add", p, "--key-stdin", stdin=FAKE_KEY)
    for p, cap in (("treg", "0.05"), ("monid", "0.05"), ("o11", "0.02")):
        cli("provider", "set", p, "--allow-paid", "--max-cost-usd", cap)
    for c in ("claude", "codex", "pi"):
        cli("install", c)
    cli("budget", "set", "--max-total-usd", "20")

    # Logs: a few days of calls this month (UTC), so cards show spend and the chart has bars.
    now = datetime.datetime.now(datetime.timezone.utc)
    tools = {"treg": "scrapecreators.reddit.search.posts", "monid": "scrapecreators/reddit/search",
             "o11": "perplexity.search", "toolrouter": "firecrawl_scrape"}
    plan = [("treg", 0.00188), ("monid", 0.002), ("o11", 0.005), ("toolrouter", 0)]
    rows = []
    per_day = [3, 5, 4, 8, 6, 9, 7, 12, 10, 14]
    start = now - datetime.timedelta(hours=10)  # today's rows end before now
    for back in range(min(now.day - 1, len(per_day) - 1), -1, -1):
        day = start - datetime.timedelta(days=back)
        for n, (prov, cost) in enumerate(plan):
            for i in range(max(1, per_day[-1 - back] - n * 2)):
                ts = (day + datetime.timedelta(minutes=i * 23 + n * 5)).isoformat().replace("+00:00", "Z")
                rows.append((ts, prov, tools[prov], "ok", None, cost, "listed", 900 + i * 40, '{"demo":true}', None, 1, None))
        if back in (1, 4, 6):
            ts = (day + datetime.timedelta(minutes=200)).isoformat().replace("+00:00", "Z")
            rows.append((ts, "o11", "perplexity.search", "blocked", "over cap", None, None, None, '{"demo":true}', None, None, "over_cap"))
        if back in (2, 5):
            ts = (day + datetime.timedelta(minutes=250)).isoformat().replace("+00:00", "Z")
            rows.append((ts, "monid", tools["monid"], "error", "upstream timeout", None, None, 30000, '{"demo":true}', None, 1, None))
    db = sqlite3.connect(demo / "as/tt-switch.db")
    cols = "ts, provider, tool, status, reason, cost_usd, cost_source, duration_ms, args, request_id, attempt, code"
    db.executemany(f"INSERT INTO calls ({cols}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", sorted(rows))
    db.commit()
    db.close()

    balances = {"treg": 18.42, "monid": 9.75, "o11": 4.6, "toolrouter": 12.3}
    stamp = now.isoformat().replace("+00:00", "Z")

    def fake(argv):
        if argv[:2] == ["provider", "balance"]:
            pid = argv[2]
            return json.dumps({"id": pid, "supported": True, "usd": balances.get(pid), "source": "official", "note": None, "checkedAt": stamp})
        if argv[:2] == ["provider", "test"]:
            pid = argv[2]
            return json.dumps({"id": pid, "supported": True, "ok": True, "status": "ok", "keyChecked": True,
                               "balanceUsd": balances.get(pid), "message": "ok"})
        if argv[:1] == ["route"]:
            p = subprocess.run(["node", str(CLI), *argv, "--json"], env=env, capture_output=True, text=True, timeout=60)
            r = json.loads(p.stdout)
            # Fake keys cannot reach Monid / o11, so give their rows the listed price of the same upstream plus a margin.
            ref = {c["implementation"]: c["priceUsd"] for c in r["candidates"] if c.get("priceUsd")}
            for n, c in enumerate(r["candidates"]):
                if c["status"] in ("unavailable", "needs_key", "billing_unknown", "price_unknown") and c["implementation"] in ref:
                    c.update(status="callable", billing="paid", hasKey=True, priceSource="official-live", priceModel="per_call",
                             priceVaries=False, priceUsd=round(ref[c["implementation"]] * (1.1 + 0.15 * n), 5), reason="")
            ok = sorted((c for c in r["candidates"] if c["status"] == "callable"), key=lambda c: c["priceUsd"] or 0)
            for i, c in enumerate(ok, 1):
                c["rank"] = i
            r["order"] = [c["toolId"] for c in ok]
            r["chosen"] = ok[0]["toolId"] if ok else r["chosen"]
            r["candidates"] = ok + [c for c in r["candidates"] if c["status"] != "callable"]
            return json.dumps(r)
        return None

    fake_reply = fake
    ctx = browser.new_context(viewport={"width": 1280, "height": 820}, device_scale_factor=2, color_scheme="light", locale="en-US")
    ctx.add_init_script(IPC)
    ctx.add_init_script("localStorage.setItem('theme', 'light')")
    ctx.add_init_script("localStorage.setItem('tt-switch.language', 'en')")
    ctx.add_init_script("localStorage.setItem('tt-switch.guide.dismissed', '1')")
    page = ctx.new_page()
    page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))
    texts, problems = [], {}

    def shot(name, dom=True):
        page.add_style_tag(content="[data-sonner-toaster] { display: none !important; }")
        page.mouse.move(5, 5)
        page.wait_for_timeout(2500)
        found = page.evaluate(OVERFLOW_JS)
        if found:
            problems[name] = found
        visible = page.evaluate("document.body.innerText")
        # The add page holds the typed (masked) fake key in its input, so only its visible text is checked.
        texts.append(page.content() if dom else visible)
        if re.search(r"[\u3000-\u9fff\uff00-\uffef]", visible):
            problems.setdefault(name, []).append("CJK on screen")
        raw = out / f".raw-{name}.png"
        page.screenshot(path=str(raw))
        frame(raw, out / f"{name}.png")
        raw.unlink()
        print(out / f"{name}.png")

    page.goto(f"{base}#providers")
    for pid in ("treg", "monid", "o11", "toolrouter"):
        page.get_by_test_id(f"provider-card-{pid}").wait_for()
    page.wait_for_load_state("networkidle")
    shot("en-01-home")

    page.get_by_role("button", name="Add provider").first.click()
    page.get_by_role("heading", name="Add provider").wait_for()
    page.get_by_role("radio", name="Monid").click()
    key = page.get_by_role("textbox", name="API Key")
    key.fill(FAKE_KEY)
    assert key.get_attribute("type") == "password"
    shot("en-02-add-provider", dom=False)
    page.get_by_role("button", name="Cancel").click()

    page.goto(f"{base}#tools")
    page.reload()
    page.get_by_role("tab", name=re.compile("cheapest", re.I)).click()
    page.get_by_test_id("status-treg").first.wait_for(timeout=60000)
    page.wait_for_load_state("networkidle")
    shot("en-03-tools-compare")

    page.goto(f"{base}#logs")
    page.reload()
    page.get_by_role("heading", name="Logs & spending").first.wait_for()
    page.wait_for_load_state("networkidle")
    # The overview numbers count up (NumberTicker spring, ~4 s); shoot only once they show the CLI's totals.
    s = json.loads(cli("logs", "summary", "--window", "month"))
    parts = s["okCalls"] + s["errorCalls"] + s["blockedCalls"]
    by_provider = sum(p["calls"] for p in s["byProvider"])
    by_day = sum(d["ok"] + d["error"] + d["blocked"] for d in s["byDay"])
    print(f"logs summary: total {s['totalCalls']}, parts {parts}, by provider {by_provider}, by day {by_day}")
    assert s["totalCalls"] == parts == by_provider == by_day, "demo log totals do not add up"
    page.get_by_text(f"{s['totalCalls']:,}", exact=True).first.wait_for(timeout=15000)
    page.wait_for_function("""() => { const t = [...document.querySelectorAll('span.tracking-wider')].map(e => e.textContent).join('|');
      const ok = window.__ticks === t; window.__ticks = t; return ok }""", polling=700, timeout=15000)
    shot("en-04-logs")
    ctx.close()

    for name, found in problems.items():
        print(f"layout {name}:", *found, sep="\n  ")
    leaks = [r for r in replies + argvs if FAKE_KEY in r] + [t for t in texts if FAKE_KEY in t]
    print(f"problems: {len(problems)}; IPC replies checked: {len(replies)}; leaks: {len(leaks)}")
    if leaks:
        sys.exit("fake key leaked")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    if mode in ("--phase3", "--phase4", "--ccstyle", "--custom", "--simple", "--i18n", "--en-readme"):
        try:
            {"--phase3": phase3, "--phase4": phase4, "--ccstyle": ccstyle, "--custom": custom, "--simple": simple, "--i18n": i18n_mode,
             "--en-readme": en_readme}[mode](browser)
        except Exception:
            for c in browser.contexts:
                for pg in c.pages:
                    pg.screenshot(path="/tmp/efa-phase-fail.png")
            print("\n".join(r[:300] for r in replies[-4:]), file=sys.stderr)
            raise
        browser.close()
        server.shutdown()
        sys.exit(0)
    if walk:
        walkthrough(browser)
        browser.close()
        server.shutdown()
        sys.exit(0)
    for theme in ["light", "dark"]:
        ctx = browser.new_context(viewport={"width": 1280, "height": 820}, device_scale_factor=2, color_scheme=theme)
        ctx.add_init_script(IPC)
        ctx.add_init_script(f"localStorage.setItem('theme', '{theme}')")
        ctx.add_init_script("localStorage.setItem('tt-switch.guide.dismissed', '1')")
        page = ctx.new_page()
        page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))
        for name, route, extra in SHOTS:
            if theme == "dark" and name not in ("01-providers", "02-tools-compare"):
                continue
            page.goto(f"{base}#{route}")
            page.reload()
            page.wait_for_load_state("networkidle")
            if extra == "search":
                page.get_by_label("搜索工具").fill("weather")
                page.get_by_role("button", name="搜索", exact=True).click()
            elif extra == "restore":
                page.get_by_role("button", name="恢复 Codex 配置").click()
                page.get_by_text("最新").wait_for()
            elif extra is None and route == "tools":
                page.get_by_role("tab", name="同一件事谁家便宜").click()
            elif extra == "palette":
                page.keyboard.press("Meta+k")
                page.keyboard.type("image")
            page.wait_for_timeout(1800)  # let NumberTicker / BlurFade animations finish
            path = out / f"{name}{'-dark' if theme == 'dark' else ''}.png"
            page.screenshot(path=str(path))
            print(path)
        ctx.close()
    browser.close()
server.shutdown()
