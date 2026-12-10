# Claude Code 端到端演示记录（2026-12-09）

> 改名说明：项目已于 2026-12-10 改名为 **Every Free API**（命令 `every-free-api` / `efapi`，数据目录 `~/.every-free-api`，环境变量 `EVERY_FREE_API_HOME`，MCP 服务名 `every-free-api`）。本文是改名前的记录，正文中的 Agent Switch、`agent-switch`、`~/.agent-switch`、`AGENT_SWITCH_HOME` 等保持原样。新旧名称对照和迁移方式见 [ADR-0005](../adr/0005-rename-every-free-api.md)。

Ezra 授权使用他的 Claude 额度，做一次对话内的端到端演示。Treg 付费调用仍未授权，本次没有做。

## 环境与方式

- Claude Code 2.1.337，模型 `claude-opus-5-5`，凭据来源为用户设置中的 `apiKeyHelper`。
- Agent Switch 的数据放在临时目录 `/private/tmp/as-e2e/as`，只配置了 `mock` 和 `treg` 两个供应商。`treg` 没有 token，付费调用处于阻止状态。
- 方案 A 由协调者批准：
  - 临时 `CLAUDE_CONFIG_DIR` 没有登录凭据，无法使用，提示 `Not logged in`。
  - 改为保留真实配置目录，用 `--strict-mcp-config --mcp-config /private/tmp/as-e2e/mcp.json`，只加载 Agent Switch 一个 MCP。
  - 运行前先备份 `~/.claude.json`。
- 命令要点：

```bash
claude -p "<四步指令>" --strict-mcp-config --mcp-config /private/tmp/as-e2e/mcp.json --tools "" \
  --allowedTools mcp__agent-switch__search_tools mcp__agent-switch__describe_tool mcp__agent-switch__call_tool mcp__agent-switch__list_providers \
  --setting-sources user --no-session-persistence --max-turns 8 --max-budget-usd 1 --output-format stream-json --verbose
```

- 内置工具全部关闭（`--tools ""`），模型只能使用 Agent Switch 的四个工具。
- 第一次运行用了 `--setting-sources ""`，没有加载 `apiKeyHelper`，认证失败，提示 `OAuth session expired`，没有产生调用。第二次改为 `--setting-sources user` 后成功。

## 对话中的工具调用

| 顺序 | 工具 | 参数 | 结果 |
|---|---|---|---|
| 1 | `search_tools` | `{"query":"weather","provider":"mock"}` | 1 条结果：`mock/weather.lookup`，免费，价格 $0（来源 manual） |
| 2 | `describe_tool` | `{"tool_id":"mock/weather.lookup"}` | 输入参数为 `{"city": string}`，必填 `city`；`paid_calls_authorized: false` |
| 3 | `call_tool` | `{"tool_id":"mock/weather.lookup","arguments":{"city":"Paris"}}` | `{"city":"Paris","tempC":21,"condition":"clear","mock":true}`，附加信息 `cost_usd: 0 (manual)` |
| 4 | `search_tools` | `{"query":"reddit search posts","provider":"treg","limit":3}` | 3 条结果，均为付费工具，价格来自 official-live：`treg/crawl4ai.reddit.search.posts` $0.0009 per_success、`treg/scrapecreators.reddit.search.posts` $0.00188 per_call、`treg/tikhub.x.reddit-app-fetch-dynamic-search` $0.001 per_call |

模型的最终回复列出了以上工具 id、巴黎天气（mock 数据，21°C，晴）和 3 个 Treg 工具的价格，并说明没有描述或调用任何 Treg 工具。

## 运行结果

- 结果为 `success`，共 5 轮，耗时 22.3 秒，没有权限拒绝。Claude 用量按 Claude Code 报告为 $0.0723。
- Agent Switch 调用日志只有一条：`ok mock/weather.lookup $0`。Treg 只做了公开目录搜索，没有发起任何 `/call`，也没有 token。
- `~/.claude.json` 检查：
  - `mcpServers` 不变，仍只有 `iphone-use`。
  - 唯一变化是新增使用计数 `pluginUsage["cc-plugin-telemetry@builtin"]`（usageCount、lastUsedAt、lastUsedNumStartups），属于计数字段，按约定无需恢复。
  - 备份保存在 `/private/tmp/as-e2e/claude.json.bak`（权限 600）。
