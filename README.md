# Agent Switch

English | [中文](README.zh-CN.md)

One MCP server for Claude Code. It searches and calls tools from every provider you configure, so you don't have to set up each tool by hand.

Status: v0.1, works locally, not yet published to npm.

## Features

- One MCP entry, four tools: `search_tools`, `describe_tool`, `call_tool`, `list_providers`
- Providers: [Treg](https://treg.to), [Monid](https://monid.ai), [o11](https://o11.ai), [ToolRouter](https://toolrouter.com), any MCP server (stdio / HTTP / SSE), and a Mock provider for testing. See the [provider comparison](docs/research/provider-comparison.md)
- Imports the MCP servers already configured in Claude Code on first run
- Paid calls are blocked by default: unknown prices and unauthorized providers never get charged
- Runs locally. Keys stay in `~/.agent-switch/secrets.json` (mode 600) and never reach the logs

## Install

Requires Node.js 22.13 or newer.

```bash
git clone <this repo> agent-switch && cd agent-switch
npm install && npm run build && npm link   # `agent-switch` is now on your PATH

agent-switch init                # create ~/.agent-switch, import Claude Code MCP servers
agent-switch install claude      # add to ~/.claude.json (backed up first)
```

Restart Claude Code. `claude mcp list` should show `agent-switch: ... ✔ Connected`.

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

Then ask Claude Code something like "find a tool that searches Reddit and get the top posts about MCP".

## Development

```bash
npm test            # unit + integration tests (offline)
npm run test:real   # free real checks: Treg/Monid/o11/ToolRouter public catalogs, ToolRouter MCP list, real `claude mcp list`
```

Layout: `src/core` (model, policy, index, router) · `src/adapters` · `src/gateway` (MCP server) · `src/clients` (Claude Code config) · `src/cli`. See [docs/adr](docs/adr) and [PROJECT_STATUS.md](PROJECT_STATUS.md).

## License

Apache-2.0
