# Agent Switch

English | [中文](README.zh-CN.md)

One MCP server for Claude Code, Codex and Pi. It searches and calls tools from every provider you configure, so you don't have to set up each tool by hand.

Status: v0.1, works locally, not yet published to npm.

## Features

- One MCP entry, four tools: `search_tools`, `describe_tool`, `call_tool`, `list_providers`
- Providers: [Treg](https://treg.to), [Monid](https://monid.ai), [o11](https://o11.ai), [ToolRouter](https://toolrouter.com), any MCP server (stdio / HTTP / SSE), and a Mock provider for testing. See the [provider comparison](docs/research/provider-comparison.md)
- Installs into Claude Code, Codex (`~/.codex/config.toml`) and Pi (`~/.pi/agent/mcp.json`): backs up first, writes atomically, keeps comments and your other servers, and `restore` puts any backup back
- Imports the MCP servers already configured in Claude Code (on first run), Codex or Pi
- Paid calls are blocked by default: unknown prices and unauthorized providers never get charged
- Standard capabilities (`web.search`, `web.scrape`, `reddit.search`, `youtube.get_transcript`) with a price comparison across providers and deterministic routing: Free Only, Free First, Lowest Cost, Manual
- Global budget caps, request IDs so a retry is never charged twice, and logged failover for read-only tools only
- Runs locally. Keys stay in `~/.agent-switch/secrets.json` (mode 600) and never reach the logs
- macOS desktop app (preview) with Node built in: providers, capability price comparison, install for Claude Code, Codex and Pi, logs and spend, budget. See [Desktop app](#desktop-app-macos-preview)

## Install

Requires Node.js 22.13 or newer. The [desktop app](#install-the-app) needs no Node.

```bash
git clone <this repo> agent-switch && cd agent-switch
npm install && npm run build && npm link   # `agent-switch` is now on your PATH

agent-switch init                # create ~/.agent-switch, import Claude Code MCP servers
agent-switch install claude      # add to ~/.claude.json (backed up first)
agent-switch install codex       # add [mcp_servers.agent-switch] to ~/.codex/config.toml
agent-switch install pi          # add to ~/.pi/agent/mcp.json
```

Restart the client, then check:

| Client | Check | Expect |
| --- | --- | --- |
| Claude Code | `claude mcp list` | `agent-switch: ... ✔ Connected` |
| Codex | `codex mcp list` | `agent-switch ... enabled` |
| Pi | `pi mcp list` | `agent-switch: connected, 4 tools` |

Each client also has `uninstall <client>`, `import <client>` and `restore <client>`:

```bash
agent-switch install codex --dry-run    # print the entry, write nothing
agent-switch uninstall pi               # remove only the agent-switch entry (backed up first)
agent-switch import codex               # copy Codex's MCP servers in as providers (blocked until marked free)
agent-switch restore codex --list       # backups in ~/.agent-switch/backups, newest first
agent-switch restore codex              # put the newest backup back (the current file is backed up too)
```

The entry runs Node through a path that survives upgrades: with Homebrew it is `/opt/homebrew/bin/node` (or `<prefix>/opt/<formula>/bin/node`), not the versioned Cellar folder, so `brew upgrade` does not break it. Other Node installs keep their own path; with nvm or similar, pass `--node <path>`. An entry written by an older version is updated in place by running `install` again.

Config folders follow each client's own override: `CLAUDE_CONFIG_DIR`, `CODEX_HOME` (must already exist), `PI_CODING_AGENT_DIR`. Install writes the user-level config only; `import --project <dir>` also reads the project-level one. Agent Switch edits the files itself instead of calling `codex mcp add` / `pi mcp add`, because those make no backup and drop your own settings on re-add; see [ADR 0003](docs/adr/0003-codex-and-pi-clients.md).

## Usage

```bash
agent-switch provider presets                 # endpoints, auth method, where to get a key
agent-switch provider add treg --key-stdin    # paste the Treg token; or set TREG_TOKEN
agent-switch provider add mcp --id fs --command npx --arg -y --arg @modelcontextprotocol/server-filesystem --arg ~/Documents
agent-switch provider list
agent-switch provider test treg               # manual connection test, free
agent-switch provider balance monid           # account balance (Monid, o11, ToolRouter), free read

agent-switch search reddit posts              # same search the agent uses
agent-switch logs                             # recent calls, arguments redacted
```

Spending is off until you allow it per provider:

```bash
agent-switch provider set treg --allow-paid --max-cost-usd 0.05   # per-call ceiling
agent-switch provider set fs --billing free                       # MCP servers start as "unknown" and are blocked
```

### Tool platforms

| Preset | Endpoint | Key (env) | Get a key | Search without a key | Prices |
| --- | --- | --- | --- | --- | --- |
| `treg` | https://treg.to | `TREG_TOKEN` | https://treg.to | yes | per endpoint, official |
| `monid` | https://api.monid.ai | `MONID_API_KEY` | https://monid.ai (dashboard or `monid setup`) | yes | per endpoint, official; free `sft/...` tools |
| `o11` | https://go.o11.ai | `O11_API_KEY` (card key) | https://go.o11.ai/connect | yes (public tool reference, estimated prices) | live prices with a key |
| `o11-mcp` | https://go.o11.ai/mcp | `O11_API_KEY` | same | no | `call` price unknown, so blocked |
| `toolrouter` | https://api.toolrouter.com | `TOOLROUTER_API_KEY` (`tr_live_...`) | https://toolrouter.com/dashboard/api-keys | yes | free skills run; paid skills list no price, so blocked |
| `toolrouter-mcp` | https://api.toolrouter.com/mcp | `TOOLROUTER_API_KEY` | same | tool list only | `use_tool`/`route` price unknown, so blocked |

The `-mcp` presets wrap the platform's official MCP server and expose only an allowlist; account, key, top-up and team tools stay hidden. Monid's MCP needs OAuth, which agent-switch does not do yet, so Monid uses its HTTP API. When paid calls are allowed, the per-call ceiling is passed to the platform (`maxCost` for Monid, `maxCostMicros` for o11); with no authorization it sends 0, so only free runs go through.

### Standard capabilities and routing

A capability is one job that several providers sell under different tool names, e.g. `reddit.search`. Each one is a JSON file in [registry/capabilities](registry/capabilities) with input/output schemas and a mapping per provider. Only tools that hit the same upstream API with the same parameters, on at least two platforms, are listed; tools only one platform offers and look-alikes that were rejected, and why, are in [registry/excluded.json](registry/excluded.json). See [ADR 0002](docs/adr/0002-capabilities-and-routing.md).

```bash
agent-switch capabilities                         # list capabilities and their implementations
agent-switch compare reddit.search                # price table across providers, no call made
agent-switch route web.search --strategy lowest-cost   # which provider would be used, and why
agent-switch call web.search --args '{"query":"mcp"}' --request-id my-1   # reuse the id to retry safely

agent-switch strategy lowest-cost --order treg,o11    # default strategy and provider preference
agent-switch budget set --max-per-call-usd 0.01 --max-total-usd 2 --window month
agent-switch budget                                   # limits and spend in the current window
```

| Strategy | Picks |
| --- | --- |
| `free-only` | only free tools |
| `free-first` (default) | free tools first; if none can be called, authorized paid tools from cheapest to most expensive (equal prices: your provider order). Unknown prices are never picked |
| `lowest-cost` | cheapest known price (equal prices: your provider order); unknown prices are never picked |
| `manual` | your provider order only (`--provider a --provider b`, or `strategy manual --order a,b`) |

Each price shows its source: `official-live`, `local-estimate`, `manual` or `unknown`. A provider without a key still appears in the table as "需要 Key (key required)" but is never called. A capability with no implementation on two platforms stays listed but shows as not routable and is never called. Read-only capabilities fail over to the next provider and log each attempt. Capabilities with side effects, or a call whose outcome is unknown, never fail over automatically. In MCP, `search_tools` adds a `capabilities` comparison and `call_tool` accepts `capability`, `strategy`, `providers` and `request_id`. Native `provider/tool` calls work as before.

Then ask Claude Code something like "find a tool that searches Reddit and get the top posts about MCP".

## Desktop app (macOS, preview)

`apps/desktop` is a Tauri 2 + React + shadcn/ui app with five pages: Providers (status, key, balance, connection test), Tools & capabilities (search, per-capability price comparison, which provider the strategy picks and why), Clients (install, uninstall and restore a backup for Claude Code, Codex and Pi), Logs & spend (calls, spend, budget caps) and Settings (default strategy, budget). It runs the CLI with `--json` and adds no logic of its own.

![Tools & capabilities](docs/screenshots/02-tools-compare.png)

### Install the app

The app carries the CLI and its own Node runtime, so you need neither Node nor the command-line install. It is macOS only, one build per architecture (Apple silicon `aarch64`, Intel `x86_64`), about 145 MB installed (about 47 MB zipped).

1. Unzip it and drag `Agent Switch.app` into `/Applications`.
2. Open it. The first time, macOS stops it with "“Agent Switch” Not Opened … Apple could not verify “Agent Switch” is free of malware". Allow it once in either of these ways:
   - **System Settings:** click **Done**, open **System Settings > Privacy & Security**, scroll to **Security**, click **Open Anyway** next to "“Agent Switch” was blocked", confirm with **Open Anyway** and your password or Touch ID.
   - **Terminal:**
     ```bash
     xattr -cr "/Applications/Agent Switch.app"
     ```
     This removes the quarantine flag the browser put on the download. Then open the app normally.

Why: the app is not signed with an Apple Developer ID or notarized by Apple yet (like CC Switch in its early releases). Gatekeeper only lets downloaded apps through without asking when they are, so macOS asks you to decide. Only do this for a copy you got from this project. Background in [ADR 0004](docs/adr/0004-desktop-app.md), section 4.6.

When you install Claude Code, Codex or Pi from the app, it copies its CLI to `~/.agent-switch/bin/agent-switch` and points the client there, so moving or deleting the app does not break the clients. Opening a newer app updates that copy. To remove everything, uninstall the clients in the app first, then delete the app and `~/.agent-switch/bin`.

### Build it yourself

```bash
npm run build && cd apps/desktop && npm install
npm run tauri dev   # development: uses the repo's dist/cli/index.js and your Node
npm run app         # Agent Switch.app with the bundled CLI, in src-tauri/target/release/bundle/macos/
```

More screenshots in [docs/screenshots](docs/screenshots). Details: [apps/desktop/README.md](apps/desktop/README.md), [ADR 0004](docs/adr/0004-desktop-app.md), [credits](apps/desktop/CREDITS.md).

## Development

```bash
npm test            # unit + integration tests (offline)
npm run test:real   # free real checks: Treg/Monid/o11/ToolRouter public catalogs, live price comparison, ToolRouter MCP list,
                    # real `claude mcp list`, `codex mcp list` + a Codex app-server tool call, `pi mcp list` (temp config dirs)
AGENT_SWITCH_REAL_CONVERSATION=1 npm run test:real   # also one short real Codex and Pi conversation that calls the Mock tool
                    # (uses your logged-in accounts and quota; config files are not changed and are hash-checked)
```

Layout: `src/core` (model, policy, index, capabilities, routing, router) · `registry` (capability data) · `src/adapters` · `src/gateway` (MCP server) · `src/clients` (Claude Code, Codex, Pi config) · `src/cli` · `apps/desktop` (Tauri UI). See [docs/adr](docs/adr) and [PROJECT_STATUS.md](PROJECT_STATUS.md).

## License

Apache-2.0
