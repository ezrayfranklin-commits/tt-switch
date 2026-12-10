#!/usr/bin/env bash
# Build an isolated, offline demo data dir for screenshots and manual testing.
# Uses only Mock providers (no keys, no network, no money). Never touches ~/.every-free-api, ~/.claude.json,
# ~/.codex or ~/.pi: every client config lives under the demo dir.
#
#   apps/desktop/scripts/demo-home.sh /tmp/as-demo
#   HOME=/tmp/as-demo/home EVERY_FREE_API_HOME=/tmp/as-demo/as CLAUDE_CONFIG_DIR=/tmp/as-demo/claude \
#     CODEX_HOME=/tmp/as-demo/codex PI_CODING_AGENT_DIR=/tmp/as-demo/pi-agent npm run tauri dev
#
# EVERY_FREE_API_BIN=<standalone binary> runs that instead of `node dist/cli/index.js` (no Node needed).
set -euo pipefail

DIR="${1:?usage: demo-home.sh <empty dir>}"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
CLI="$ROOT/dist/cli/index.js"
BIN="${EVERY_FREE_API_BIN:-}"
[ -n "$BIN" ] || [ -f "$CLI" ] || { echo "build the CLI first: (cd $ROOT && npm run build)" >&2; exit 1; }

export HOME="$DIR/home" EVERY_FREE_API_HOME="$DIR/as" CLAUDE_CONFIG_DIR="$DIR/claude" CODEX_HOME="$DIR/codex" PI_CODING_AGENT_DIR="$DIR/pi-agent"
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$CODEX_HOME" "$PI_CODING_AGENT_DIR" "$EVERY_FREE_API_HOME/registry/capabilities"
as() { if [ -n "$BIN" ]; then "$BIN" "$@"; else node "$CLI" "$@"; fi; }

as init --no-import >/dev/null
# A second Mock provider with paid calls authorized up to $0.05, so the comparison has paid candidates.
as provider add mock --id mock-paid --name "Mock (paid allowed)" >/dev/null
as provider set mock-paid --allow-paid --max-cost-usd 0.05 >/dev/null

# Demo-only capability served by the Mock tools. Lives in this temp dir's local registry, not in the repo registry.
# The second platform ("o11") is required by the two-platform rule; no o11 provider is configured, so it adds no candidate.
cat >"$EVERY_FREE_API_HOME/registry/capabilities/demo.lookup.json" <<'JSON'
{
  "id": "demo.lookup",
  "version": 1,
  "title": "Demo lookup (Mock only)",
  "description": "Demo capability for screenshots: the same job served by free, paid and unknown-price Mock tools.",
  "keywords": ["demo", "mock", "weather"],
  "sideEffect": false,
  "safeRetry": true,
  "cacheable": true,
  "input": { "type": "object", "properties": { "city": { "type": "string" } }, "required": ["city"] },
  "output": { "type": "object", "properties": { "text": { "type": "string" } } },
  "implementations": [
    {
      "id": "free-weather",
      "upstream": "mock weather.lookup",
      "params": { "city": "city" },
      "output": { "text": "text" },
      "providers": {
        "mock": { "tool": "weather.lookup", "verification": "contract", "evidence": "demo" },
        "o11": { "tool": "demo-weather", "verification": "contract", "evidence": "demo" }
      }
    },
    {
      "id": "paid-image",
      "upstream": "mock image.generate",
      "params": { "city": "prompt" },
      "output": { "text": "url" },
      "providers": {
        "mock": { "tool": "image.generate", "verification": "contract", "evidence": "demo" },
        "o11": { "tool": "demo-image", "verification": "contract", "evidence": "demo" }
      }
    },
    {
      "id": "unknown-price",
      "upstream": "mock mystery.paid",
      "params": { "city": "q" },
      "output": { "text": "text" },
      "providers": {
        "mock": { "tool": "mystery.paid", "verification": "contract", "evidence": "demo" },
        "o11": { "tool": "demo-mystery", "verification": "contract", "evidence": "demo" }
      }
    }
  ]
}
JSON

as budget set --window month --max-total-usd 1 >/dev/null
# A few calls so Logs & Spend has rows: free ok, paid ok (fake $0.04), and two blocked by policy.
as call mock/echo --args '{"text":"hello"}' >/dev/null || true
as call mock/weather.lookup --args '{"city":"Hangzhou"}' >/dev/null || true
as call mock-paid/image.generate --args '{"prompt":"a lighthouse"}' >/dev/null || true
as call mock/image.generate --args '{"prompt":"a lighthouse"}' >/dev/null 2>&1 || true
as call mock/mystery.paid >/dev/null 2>&1 || true
# Clients: Claude Code installed; Codex installed with backups (a user-owned server stays untouched); Pi not installed.
printf '# my Codex config\nmodel = "gpt-5"\n\n[mcp_servers.docs]\ncommand = "npx"\nargs = ["-y", "docs-mcp"]\n' >"$CODEX_HOME/config.toml"
as install claude >/dev/null
as install codex >/dev/null
as uninstall codex >/dev/null
as install codex >/dev/null
echo "demo data in $DIR"
