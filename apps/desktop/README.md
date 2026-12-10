# Every Free API desktop (macOS)

Tauri 2 + React + shadcn/ui front end for Every Free API. It does not reimplement anything: every action runs the built CLI with `--json` through a Rust bridge with a command allowlist. See [ADR 0004](../../docs/adr/0004-desktop-app.md) and [CREDITS.md](CREDITS.md).

Pages: Providers · Tools & capabilities · Clients · Logs & spend · Settings, plus a ⌘K command palette.

## Run

```bash
npm run build                  # in the repo root: builds dist/cli/index.js
cd apps/desktop && npm install
npm run tauri dev              # opens the app against ~/.every-free-api
```

Try it with Mock data instead of your real config:

```bash
scripts/demo-home.sh /tmp/as-demo         # Mock providers, a demo capability, a few logs, temp client configs; offline, no keys
HOME=/tmp/as-demo/home EVERY_FREE_API_HOME=/tmp/as-demo/as CLAUDE_CONFIG_DIR=/tmp/as-demo/claude \
  CODEX_HOME=/tmp/as-demo/codex PI_CODING_AGENT_DIR=/tmp/as-demo/pi-agent npm run tauri dev
```

Environment: `EVERY_FREE_API_HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `PI_CODING_AGENT_DIR` (passed to the CLI), `EVERY_FREE_API_CLI` (a `.js` file is run with Node, anything else as an executable), `EVERY_FREE_API_NODE` (Node binary for `.js`; defaults to Homebrew paths, then `PATH`). The names from before the rename (`AGENT_SWITCH_HOME`, `AGENT_SWITCH_CLI`, `AGENT_SWITCH_NODE`) still work; see [ADR 0005](../../docs/adr/0005-rename-every-free-api.md).

Which CLI the app runs: `EVERY_FREE_API_CLI` if set; a release build uses its bundled `Contents/MacOS/every-free-api`; a debug build (`tauri dev`) prefers the repo's `dist/cli/index.js` and falls back to the bundled one. Settings shows the mode and paths.

## Build the .app

```bash
npm run sidecar            # only the bundled CLI: src-tauri/binaries/every-free-api-aarch64-apple-darwin
npm run app                # root npm run build + sidecar + tauri build
# src-tauri/target/release/bundle/macos/Every Free API.app  (about 145 MB)
```

`scripts/build-sidecar.mjs` bundles `dist/cli/index.js` with esbuild, downloads the official Node v26.15.0 for darwin-arm64 (checked against `SHASUMS256.txt`, cached in `~/.cache/every-free-api-node`) and turns it into a Node single executable application with `node --build-sea`. `npm run app` merges `src-tauri/tauri.bundle.conf.json` (sidecar, Node license, ad-hoc signing with `Entitlements.plist`), so plain `cargo build` and `tauri dev` do not need the sidecar.

Apple silicon (arm64) Macs only; there is no Intel build (Ezra, 2026-12-09). Build on an Apple silicon Mac.

Not signed with a Developer ID and not notarized: see the root README for how users open it, and [ADR 0004](../../docs/adr/0004-desktop-app.md) section 4 for the reasons.

## Test

```bash
npm test                                  # component tests (Vitest + Testing Library)
npx eslint . && npx tsc -b
cd src-tauri && cargo test --lib          # allowlist + real CLI through the bridge, incl. install/uninstall/restore of all three clients in temp dirs (needs root npm run build)
npm run test:real --prefix ../..   # includes the bundled CLI (src-tauri/binaries) without Node on PATH: providers, prices, Mock call, all three clients connect (temp dirs)
EVERY_FREE_API_STANDALONE="$PWD/src-tauri/target/release/bundle/macos/Every Free API.app/Contents/MacOS/every-free-api" npm run test:real --prefix ../..   # same, against the built .app
python3 scripts/screenshots.py /tmp/as-demo ../../docs/screenshots   # after npm run build here
```
