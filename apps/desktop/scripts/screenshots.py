#!/usr/bin/env python3
"""Screenshot every page of the built desktop UI in headless Chrome, backed by the real CLI.

Used when the native Tauri window cannot be captured (for example, the Mac screen is locked).
The page is the production build (apps/desktop/dist). A stand-in for the Tauri IPC answers
`invoke("every_free_api", {args})` by running `node dist/cli/index.js <args> --json`, the same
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
STDIN_ALLOWED = {("provider", "add"), ("provider", "set")}

mode = sys.argv[1] if sys.argv[1] in ("--walkthrough", "--phase3") else None
walk = mode is not None
if walk:
    sys.argv.pop(1)
    allowed = WALK_ALLOWED | {"describe", "call"}
else:
    allowed = ALLOWED
demo, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
# Every IPC reply, for the walkthrough's key leak check.
replies: list[str] = []
# Every config location points into the demo dir; the real ~/.claude.json, ~/.codex and ~/.pi are never read.
env = {**os.environ, "HOME": str(demo / "home"), "EVERY_FREE_API_HOME": str(demo / "as"), "CLAUDE_CONFIG_DIR": str(demo / "claude"),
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
                   "data_dir": env["EVERY_FREE_API_HOME"], "claude_config_dir": env["CLAUDE_CONFIG_DIR"]}
            return self.reply(200, json.dumps(res))
        argv = args.get("args", [])
        stdin = None
        if cmd == "every_free_api_stdin" and walk and tuple(argv[:2]) in STDIN_ALLOWED:
            stdin = args.get("stdin", "")
        elif cmd != "every_free_api" or not argv or argv[0] not in allowed or any("stdin" in a for a in argv):
            return self.reply(400, json.dumps(f"not allowed: {argv}"))
        elif argv[0] == "call" and "--free-only" not in argv:
            return self.reply(400, json.dumps(f"not allowed: {argv}"))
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
    page.get_by_text("进度 0/3").or_(page.get_by_text("进度 1/3")).wait_for()
    shot("01-empty")

    # 1. Pick a preset, type a fake key (masked), enable a per-call cap of $0.05.
    page.get_by_role("button", name="Monid", exact=True).click()
    dialog = page.get_by_role("dialog")
    key = dialog.get_by_label("API Key")
    key.fill(FAKE_KEY)
    assert key.get_attribute("type") == "password"
    dialog.get_by_role("switch", name="允许付费调用").click()
    dialog.get_by_role("button", name="$0.05").click()
    shot("02-add-dialog")
    # 2. Save: the app tests the connection right away (free; the fake key is rejected).
    dialog.get_by_role("button", name="保存并测试").click()
    dialog.wait_for(state="hidden")
    page.get_by_text("Key 无效").or_(page.get_by_text("连不上")).first.wait_for(timeout=30000)
    shot("03-tested")

    # 3. Import the MCP servers already in Claude Code.
    page.get_by_role("button", name="导入 MCP").first.click()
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
    ctx.add_init_script("localStorage.setItem('every-free-api.guide.dismissed', '1')")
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
    page.get_by_role("tab", name="能力比价").click()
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

    page.get_by_role("tab", name="已禁用 (1)").click()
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


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    if mode == "--phase3":
        try:
            phase3(browser)
        except Exception:
            for c in browser.contexts:
                for pg in c.pages:
                    pg.screenshot(path="/tmp/efa-phase3-fail.png")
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
        ctx.add_init_script("localStorage.setItem('every-free-api.guide.dismissed', '1')")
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
                page.get_by_role("tab", name="能力比价").click()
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
