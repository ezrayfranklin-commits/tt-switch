# Agent Switch desktop (macOS)

Tauri 2 + React + shadcn/ui front end for Agent Switch. It does not reimplement anything: every action runs the built CLI with `--json` through a Rust bridge with a command allowlist. See [ADR 0004](../../docs/adr/0004-desktop-app.md) and [CREDITS.md](CREDITS.md).

Pages: Providers · Tools & capabilities · Clients · Logs & spend · Settings, plus a ⌘K command palette.

## Run

```bash
npm run build                  # in the repo root: builds dist/cli/index.js
cd apps/desktop && npm install
npm run tauri dev              # opens the app against ~/.agent-switch
```

Try it with Mock data instead of your real config:

```bash
scripts/demo-home.sh /tmp/as-demo         # Mock providers, a demo capability, a few logs, temp client configs; offline, no keys
HOME=/tmp/as-demo/home AGENT_SWITCH_HOME=/tmp/as-demo/as CLAUDE_CONFIG_DIR=/tmp/as-demo/claude \
  CODEX_HOME=/tmp/as-demo/codex PI_CODING_AGENT_DIR=/tmp/as-demo/pi-agent npm run tauri dev
```

Environment: `AGENT_SWITCH_HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `PI_CODING_AGENT_DIR` (passed to the CLI), `AGENT_SWITCH_CLI` (path to `dist/cli/index.js`), `AGENT_SWITCH_NODE` (Node binary; defaults to Homebrew paths, then `PATH`).

## Build a local .app

```bash
npm run tauri build
# src-tauri/target/release/bundle/macos/Agent Switch.app
```

Unsigned and not notarized. It does not bundle Node or the CLI, so it only works on the machine and checkout it was built from.

## Test

```bash
npm test                                  # component tests (Vitest + Testing Library)
npx eslint . && npx tsc -b
cd src-tauri && cargo test --lib          # allowlist + real CLI through the bridge, incl. install/uninstall/restore of all three clients in temp dirs (needs root npm run build)
python3 scripts/screenshots.py /tmp/as-demo ../../docs/screenshots   # after npm run build here
```
