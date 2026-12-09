# Agent Switch

English | [中文](README.zh-CN.md)

One MCP server for Claude Code. It searches and calls tools from every provider you configure, so you don't have to set up each tool by hand.

Status: v0.1, works locally, not yet published to npm.

## Features

- One MCP entry, four tools: `search_tools`, `describe_tool`, `call_tool`, `list_providers`
- Providers: [Treg](https://treg.to) (thousands of data/API tools behind one token), any MCP server (stdio / HTTP / SSE), and a Mock provider for testing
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

agent-switch search reddit posts              # same search the agent uses
agent-switch logs                             # recent calls, arguments redacted
```

Spending is off until you allow it per provider:

```bash
agent-switch provider set treg --allow-paid --max-cost-usd 0.05   # per-call ceiling
agent-switch provider set fs --billing free                       # MCP servers start as "unknown" and are blocked
```

Then ask Claude Code something like "find a tool that searches Reddit and get the top posts about MCP".

## Development

```bash
npm test            # unit + integration tests (offline)
npm run test:real   # free real checks: Treg public catalog, real `claude mcp list`
```

Layout: `src/core` (model, policy, index, router) · `src/adapters` · `src/gateway` (MCP server) · `src/clients` (Claude Code config) · `src/cli`. See [docs/adr](docs/adr) and [PROJECT_STATUS.md](PROJECT_STATUS.md).

## License

Apache-2.0
