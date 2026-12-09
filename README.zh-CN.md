# Agent Switch

[English](README.md) | 中文

给 Claude Code 用的单个 MCP 服务器。它能搜索并调用你配置的所有供应商的工具，不用再一个个手动配置。

状态：v0.1，可在本地运行，尚未发布到 npm。

## 功能

- 一个 MCP 入口，提供四个工具：`search_tools`、`describe_tool`、`call_tool`、`list_providers`
- 支持的供应商：[Treg](https://treg.to)、[Monid](https://monid.ai)、[o11](https://o11.ai)、[ToolRouter](https://toolrouter.com)、任意 MCP 服务器（stdio、HTTP、SSE），以及用于测试的 Mock。各平台对比见 [供应商对比](docs/research/provider-comparison.md)
- 首次运行时导入 Claude Code 里已经配置的 MCP 服务器
- 付费调用默认阻止，价格未知或未授权的供应商不会产生费用
- 本地运行，密钥只存在 `~/.agent-switch/secrets.json`（权限 600），不进入日志

## 安装

需要 Node.js 22.13 或更高版本。

```bash
git clone <本仓库地址> agent-switch && cd agent-switch
npm install && npm run build && npm link   # 之后可直接使用 agent-switch 命令

agent-switch init                # 创建 ~/.agent-switch，导入 Claude Code 的 MCP 服务器
agent-switch install claude      # 写入 ~/.claude.json，写入前自动备份
```

重启 Claude Code 后运行 `claude mcp list`，应能看到 `agent-switch: ... ✔ Connected`。

## 使用

```bash
agent-switch provider presets                 # 查看接口地址、认证方式和获取密钥的网址
agent-switch provider add treg --key-stdin    # 粘贴 Treg token，也可设置环境变量 TREG_TOKEN
agent-switch provider add mcp --id fs --command npx --arg -y --arg @modelcontextprotocol/server-filesystem --arg ~/Documents
agent-switch provider list
agent-switch provider test treg               # 手动测试连接，不产生费用
agent-switch provider balance monid           # 查询账户余额（Monid、o11、ToolRouter），只读，不产生费用

agent-switch search reddit posts              # 与 Agent 使用同一套搜索
agent-switch logs                             # 最近的调用记录，参数已脱敏
```

付费调用需要按供应商单独开启：

```bash
agent-switch provider set treg --allow-paid --max-cost-usd 0.05   # 设置单次调用上限
agent-switch provider set fs --billing free                       # MCP 服务器默认计费未知，会被阻止
```

### 工具平台

| 预设 | 接口地址 | 密钥（环境变量） | 获取密钥 | 无密钥能否搜索 | 价格 |
| --- | --- | --- | --- | --- | --- |
| `treg` | https://treg.to | `TREG_TOKEN` | https://treg.to | 能 | 每个接口有官方价格 |
| `monid` | https://api.monid.ai | `MONID_API_KEY` | https://monid.ai（控制台或 `monid setup`） | 能 | 每个接口有官方价格，`sft/...` 免费 |
| `o11` | https://go.o11.ai | `O11_API_KEY`（卡片密钥） | https://go.o11.ai/connect | 能（公开工具参考，价格为估算） | 有密钥时取实时价格 |
| `o11-mcp` | https://go.o11.ai/mcp | `O11_API_KEY` | 同上 | 不能 | `call` 价格未知，会被阻止 |
| `toolrouter` | https://api.toolrouter.com | `TOOLROUTER_API_KEY`（`tr_live_...`） | https://toolrouter.com/dashboard/api-keys | 能 | 免费技能可直接调用；付费技能没有公开价格，会被阻止 |
| `toolrouter-mcp` | https://api.toolrouter.com/mcp | `TOOLROUTER_API_KEY` | 同上 | 只能列出工具 | `use_tool`、`route` 价格未知，会被阻止 |

带 `-mcp` 的预设封装平台官方 MCP 服务器，只开放白名单里的工具，账户、密钥、充值和团队类工具一律隐藏。Monid 的 MCP 只支持 OAuth，agent-switch 暂不支持，所以 Monid 走 HTTP API。开启付费后，单次上限会传给平台（Monid 用 `maxCost`，o11 用 `maxCostMicros`）；未授权时传 0，平台只会执行免费调用。

之后可以直接对 Claude Code 说：“找一个能搜索 Reddit 的工具，查一下关于 MCP 的热门帖子。”

## 开发

```bash
npm test            # 单元测试和集成测试，无需联网
npm run test:real   # 免费的真实测试：Treg、Monid、o11、ToolRouter 公开目录，ToolRouter MCP 工具列表，真实运行 claude mcp list
```

目录：`src/core`（数据模型、策略、索引、路由）、`src/adapters`、`src/gateway`（MCP 服务器）、`src/clients`（Claude Code 配置）、`src/cli`。详见 [docs/adr](docs/adr) 和 [PROJECT_STATUS.md](PROJECT_STATUS.md)。

## 许可证

Apache-2.0
