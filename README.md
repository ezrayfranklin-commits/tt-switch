# TT Switch

English | [中文](README.zh-CN.md)

**Every API, free first. One entry for your agents to search and call thousands of tools at the lowest cost.**

Wiring real-world tool APIs into Claude Code, Codex or Pi usually means setting up one MCP server per provider, each with its own key, prices and pile of tools in the context. TT Switch is one MCP server for all three clients: it searches and calls tools from every provider you configure, free ones first, and blocks any paid call you have not allowed.

Status: v0.1, works locally, not yet published to npm. Formerly called Every Free API (and before that Agent Switch); see [Upgrading](#upgrading-from-every-free-api-or-agent-switch).

## Features

- One MCP entry, four tools: `search_tools`, `describe_tool`, `call_tool`, `list_providers`
- Providers: [Treg](https://treg.to), [Monid](https://monid.ai), [o11](https://o11.ai), [ToolRouter](https://toolrouter.com), any MCP server (stdio / HTTP / SSE), and a Mock provider for testing. See the [provider comparison](docs/research/provider-comparison.md)
- Installs into Claude Code, Codex (`~/.codex/config.toml`) and Pi (`~/.pi/agent/mcp.json`): backs up first, writes atomically, keeps comments and your other servers, and `restore` puts any backup back
- Imports the MCP servers already configured in Claude Code (on first run), Codex or Pi
- Paid calls are blocked by default: unknown prices and unauthorized providers never get charged
- Standard capabilities (`web.search`, `web.scrape`, `reddit.search`, `youtube.get_transcript`) with a price comparison across providers and deterministic routing: Free Only, Free First, Lowest Cost, Manual
- Global budget caps, request IDs so a retry is never charged twice, and logged failover for read-only tools only
- Runs locally. Keys stay in `~/.tt-switch/secrets.json` (mode 600) and never reach the logs
- macOS desktop app (preview) with Node built in: add providers, enter keys, switch tools on or off, compare prices, install for Claude Code, Codex and Pi, see logs and spend, set budgets and provider order, and export or import the config, all without a terminal. See [Desktop app](#desktop-app-macos-preview)

## Install

Requires Node.js 22.13 or newer. The [desktop app](#install-the-app) needs no Node.

```bash
git clone https://github.com/ezrayfranklin-commits/tt-switch.git && cd tt-switch
npm install && npm run build && npm link   # `tt-switch` and the short `ttsw` are now on your PATH

tt-switch init                # create ~/.tt-switch, import Claude Code MCP servers
tt-switch install claude      # add to ~/.claude.json (backed up first)
tt-switch install codex       # add [mcp_servers.tt-switch] to ~/.codex/config.toml
tt-switch install pi          # add to ~/.pi/agent/mcp.json
```

Restart the client, then check:

| Client | Check | Expect |
| --- | --- | --- |
| Claude Code | `claude mcp list` | `tt-switch: ... ✔ Connected` |
| Codex | `codex mcp list` | `tt-switch ... enabled` |
| Pi | `pi mcp list` | `tt-switch: connected, 4 tools` |

Each client also has `uninstall <client>`, `import <client>` and `restore <client>`:

```bash
tt-switch install codex --dry-run    # print the entry, write nothing
tt-switch uninstall pi               # remove only the tt-switch entry (backed up first)
tt-switch import codex               # copy Codex's MCP servers in as providers (blocked until marked free)
tt-switch restore codex --list       # backups in ~/.tt-switch/backups, newest first
tt-switch restore codex              # put the newest backup back (the current file is backed up too)
```

The entry runs Node through a path that survives upgrades: with Homebrew it is `/opt/homebrew/bin/node` (or `<prefix>/opt/<formula>/bin/node`), not the versioned Cellar folder, so `brew upgrade` does not break it. Other Node installs keep their own path; with nvm or similar, pass `--node <path>`. An entry written by an older version is updated in place by running `install` again.

Config folders follow each client's own override: `CLAUDE_CONFIG_DIR`, `CODEX_HOME` (must already exist), `PI_CODING_AGENT_DIR`. Install writes the user-level config only; `import --project <dir>` also reads the project-level one. TT Switch edits the files itself instead of calling `codex mcp add` / `pi mcp add`, because those make no backup and drop your own settings on re-add; see [ADR 0003](docs/adr/0003-codex-and-pi-clients.md).

`ttsw` is the same command as `tt-switch`, e.g. `ttsw search reddit posts`. The data folder can be moved with `TT_SWITCH_HOME`.

### Upgrading from Every Free API or Agent Switch

The project was called Agent Switch until 2026-12-10 and Every Free API until 2026-12-11. Nothing is deleted when you upgrade:

- On the first run, `~/.every-free-api` (or, if that does not exist, `~/.agent-switch`) is copied to `~/.tt-switch` (config, keys, logs, backups; not the old `bin/` copy) and one line on stderr says so. The old folder stays as it was; remove it yourself once you are happy.
- `EVERY_FREE_API_HOME` and `AGENT_SWITCH_HOME` (and the other `EVERY_FREE_API_*` / `AGENT_SWITCH_*` variables) still work but print a notice; rename them to `TT_SWITCH_*`.
- `tt-switch clients` shows clients that still have an old `every-free-api` or `agent-switch` entry. `tt-switch install <client>` replaces it with `tt-switch` (backed up first, your extra settings on the old entry are kept); `uninstall` removes all of them.
- The old commands `every-free-api` and `efapi` are gone; use `tt-switch` or `ttsw`. Client entries never used those names, so they keep working.

Details: [ADR 0006](docs/adr/0006-rename-tt-switch.md).

## Usage

```bash
tt-switch provider presets                 # endpoints, auth method, where to get a key
tt-switch provider add treg --key-stdin    # paste the Treg token; or set TREG_TOKEN
tt-switch provider add mcp --id fs --command npx --arg -y --arg @modelcontextprotocol/server-filesystem --arg ~/Documents
tt-switch provider list
tt-switch provider test treg               # manual connection test, free
tt-switch provider balance monid           # account balance (Monid, o11, ToolRouter), free read

tt-switch search reddit posts              # same search the agent uses
tt-switch logs                             # recent calls, arguments redacted
```

Spending is off until you allow it per provider:

```bash
tt-switch provider set treg --allow-paid --max-cost-usd 0.05   # per-call ceiling
tt-switch provider set fs --billing free                       # MCP servers start as "unknown" and are blocked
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

The `-mcp` presets wrap the platform's official MCP server and expose only an allowlist; account, key, top-up and team tools stay hidden. Monid's MCP needs OAuth, which tt-switch does not do yet, so Monid uses its HTTP API. When paid calls are allowed, the per-call ceiling is passed to the platform (`maxCost` for Monid, `maxCostMicros` for o11); with no authorization it sends 0, so only free runs go through.

### Standard capabilities and routing

A capability is one job that several providers sell under different tool names, e.g. `reddit.search`. Each one is a JSON file in [registry/capabilities](registry/capabilities) with input/output schemas and a mapping per provider. Only tools that hit the same upstream API with the same parameters, on at least two platforms, are listed; tools only one platform offers and look-alikes that were rejected, and why, are in [registry/excluded.json](registry/excluded.json). See [ADR 0002](docs/adr/0002-capabilities-and-routing.md).

```bash
tt-switch capabilities                         # list capabilities and their implementations
tt-switch compare reddit.search                # price table across providers, no call made
tt-switch route web.search --strategy lowest-cost   # which provider would be used, and why
tt-switch call web.search --args '{"query":"mcp"}' --request-id my-1   # reuse the id to retry safely

tt-switch strategy lowest-cost --order treg,o11    # default strategy and provider preference
tt-switch budget set --max-per-call-usd 0.01 --max-total-usd 2 --window month
tt-switch budget                                   # limits and spend in the current window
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

`apps/desktop` is a Tauri 2 + React + shadcn/ui app. Everyday setup works in the app without a terminal.

The app comes in Chinese and English. It follows the system language by default; switch in Settings under 语言 / Language.

![Home screen](docs/screenshots/en-01-home.png)

*Home screen: Treg, Monid, o11 and ToolRouter side by side, each with its paid-call cap, spend this month and balance. Claude Code, Codex and Pi are connected at the top.*

- **Providers:** add a provider (Treg, Monid or your own MCP server, or import MCP servers already set up in Claude Code, Codex or Pi), enter or replace its key, test the connection, check the balance, turn on paid calls with a per-call cap, disable or remove it. A saved key only shows its last characters.
- **Tools & capabilities:** search tools, compare prices per standard capability, see which provider the strategy picks and why, switch single tools on or off, and try free tools.
- **Clients:** install, uninstall and restore a backup for Claude Code, Codex and Pi.
- **Logs & spend:** spend this period, call counts, spend per provider, a chart of daily calls or spend this month, and filters by result, provider and keyword. Opening a call shows why it was blocked and links to the setting that fixes it.
- **Settings:** routing strategy, manual provider order, how many providers one call may try, budget caps (with a clear-all), export the config to Downloads (without keys), and import a config file (shows the changes first and backs up the current config).

It runs the CLI with `--json` and adds no logic of its own.

![Add a provider](docs/screenshots/en-02-add-provider.png)

*Adding a provider: pick a preset and paste its API Key; paid calls and the per-call cap sit under More settings.*

![Tools & capabilities](docs/screenshots/en-03-tools-compare.png)

*Tools & capabilities: compare what each provider charges for the same task and see which one the strategy picks.*

![Logs & spending](docs/screenshots/en-04-logs.png)

*Logs & spending: spend against the budget, spend per provider, daily calls this month and every call with its result.*

### Install the app

The app carries the CLI and its own Node runtime, so you need neither Node nor the command-line install. It runs only on Macs with Apple silicon (M1 or later); there is no Intel build. It is about 145 MB installed (about 47 MB zipped).

1. Unzip it and drag `TT Switch.app` into `/Applications`.
2. Open it. The first time, macOS stops it with "“TT Switch” Not Opened … Apple could not verify “TT Switch” is free of malware". Allow it once in either of these ways:
   - **System Settings:** click **Done**, open **System Settings > Privacy & Security**, scroll to **Security**, click **Open Anyway** next to "“TT Switch” was blocked", confirm with **Open Anyway** and your password or Touch ID.
   - **Terminal:**
     ```bash
     xattr -cr "/Applications/TT Switch.app"
     ```
     This removes the quarantine flag the browser put on the download. Then open the app normally.

Why: the app is not signed with an Apple Developer ID or notarized by Apple yet. Gatekeeper only lets downloaded apps through without asking when they are, so macOS asks you to decide. Only do this for a copy you got from this project. Background in [ADR 0004](docs/adr/0004-desktop-app.md), section 4.6.

When you install Claude Code, Codex or Pi from the app, it copies its CLI to `~/.tt-switch/bin/tt-switch` and points the client there, so moving or deleting the app does not break the clients. Opening a newer app updates that copy. To remove everything, uninstall the clients in the app first, then delete the app and `~/.tt-switch/bin`. If you used the earlier `Every Free API.app` or `Agent Switch.app`, delete it: the new app is a separate app (`dev.ttswitch.desktop`), so the theme setting has to be chosen again, and clients still pointing at the old `bin/` copy move to the new one when you install them again.

### Build it yourself

```bash
npm run build && cd apps/desktop && npm install
npm run tauri dev   # development: uses the repo's dist/cli/index.js and your Node
npm run app         # TT Switch.app with the bundled CLI, in src-tauri/target/release/bundle/macos/
```

More screenshots in [docs/screenshots](docs/screenshots). Details: [apps/desktop/README.md](apps/desktop/README.md), [ADR 0004](docs/adr/0004-desktop-app.md), [credits](apps/desktop/CREDITS.md).

## Development

```bash
npm test            # unit + integration tests (offline)
npm run test:real   # free real checks: Treg/Monid/o11/ToolRouter public catalogs, live price comparison, ToolRouter MCP list,
                    # real `claude mcp list`, `codex mcp list` + a Codex app-server tool call, `pi mcp list` (temp config dirs)
TT_SWITCH_REAL_CONVERSATION=1 npm run test:real   # also one short real Codex and Pi conversation that calls the Mock tool
                    # (uses your logged-in accounts and quota; config files are not changed and are hash-checked)
```

Layout: `src/core` (model, policy, index, capabilities, routing, router) · `registry` (capability data) · `src/adapters` · `src/gateway` (MCP server) · `src/clients` (Claude Code, Codex, Pi config) · `src/cli` · `apps/desktop` (Tauri UI). See [docs/adr](docs/adr) and [PROJECT_STATUS.md](PROJECT_STATUS.md).

## License

Apache-2.0
