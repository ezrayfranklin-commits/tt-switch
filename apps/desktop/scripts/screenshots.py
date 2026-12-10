#!/usr/bin/env python3
"""Screenshot every page of the built desktop UI in headless Chrome, backed by the real CLI.

Used when the native Tauri window cannot be captured (for example, the Mac screen is locked).
The page is the production build (apps/desktop/dist). A stand-in for the Tauri IPC answers
`invoke("every_free_api", {args})` by running `node dist/cli/index.js <args> --json`, the same
command the Rust bridge runs, against the isolated demo data from scripts/demo-home.sh.

  apps/desktop/scripts/demo-home.sh /tmp/as-demo
  (cd apps/desktop && npm run build)
  python3 apps/desktop/scripts/screenshots.py /tmp/as-demo docs/screenshots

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

demo, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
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
        if cmd != "every_free_api" or not argv or argv[0] not in ALLOWED:
            return self.reply(400, json.dumps(f"not allowed: {argv}"))
        p = subprocess.run(["node", str(CLI), *argv, "--json"], env=env, capture_output=True, text=True, timeout=60)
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

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    for theme in ["light", "dark"]:
        ctx = browser.new_context(viewport={"width": 1280, "height": 820}, device_scale_factor=2, color_scheme=theme)
        ctx.add_init_script(IPC)
        ctx.add_init_script(f"localStorage.setItem('theme', '{theme}')")
        page = ctx.new_page()
        page.on("pageerror", lambda e: print("pageerror:", e, file=sys.stderr))
        for name, route, extra in SHOTS:
            if theme == "dark" and name not in ("01-providers", "02-tools-compare"):
                continue
            page.goto(f"{base}#{route}")
            page.reload()
            page.wait_for_load_state("networkidle")
            if extra == "search":
                page.get_by_role("tab", name="工具搜索").click()
                page.get_by_label("搜索工具").fill("weather")
                page.get_by_role("button", name="搜索", exact=True).click()
            elif extra == "restore":
                page.get_by_role("button", name="恢复 Codex 配置").click()
                page.get_by_text("最新").wait_for()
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
