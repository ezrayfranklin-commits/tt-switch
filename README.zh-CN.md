# Agent Switch

[English](README.md) | 中文

给 Claude Code 用的单个 MCP 服务器。它能搜索并调用你配置的所有供应商的工具，不用再一个个手动配置。

状态：v0.1，可在本地运行，尚未发布到 npm。

## 功能

- 一个 MCP 入口，提供四个工具：`search_tools`、`describe_tool`、`call_tool`、`list_providers`
- 支持的供应商：[Treg](https://treg.to)（一个 token 调用数千个数据和 API 工具）、任意 MCP 服务器（stdio、HTTP、SSE），以及用于测试的 Mock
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

agent-switch search reddit posts              # 与 Agent 使用同一套搜索
agent-switch logs                             # 最近的调用记录，参数已脱敏
```

付费调用需要按供应商单独开启：

```bash
agent-switch provider set treg --allow-paid --max-cost-usd 0.05   # 设置单次调用上限
agent-switch provider set fs --billing free                       # MCP 服务器默认计费未知，会被阻止
```

之后可以直接对 Claude Code 说：“找一个能搜索 Reddit 的工具，查一下关于 MCP 的热门帖子。”

## 开发

```bash
npm test            # 单元测试和集成测试，无需联网
npm run test:real   # 免费的真实测试：Treg 公开目录、真实运行 claude mcp list
```

目录：`src/core`（数据模型、策略、索引、路由）、`src/adapters`、`src/gateway`（MCP 服务器）、`src/clients`（Claude Code 配置）、`src/cli`。详见 [docs/adr](docs/adr) 和 [PROJECT_STATUS.md](PROJECT_STATUS.md)。

## 许可证

Apache-2.0
