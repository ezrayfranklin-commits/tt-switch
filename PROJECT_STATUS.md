# Agent Switch 项目状态

更新于 2026-12-09（含 Claude Code 对话端到端演示）。v0.1 已能在本地运行，代码已提交到本地 Git，未推送，也没有远端。

## 已完成

- CC Switch 发展史调研见 [docs/research/cc-switch-history.md](docs/research/cc-switch-history.md)，技术栈决策见 [ADR 0001](docs/adr/0001-tech-stack.md)。
- 技术栈用 TypeScript 和 Node 22.13 以上，配官方 MCP SDK、`node:sqlite`（FTS5）、Ajv、commander、Vitest。没有图形界面。
- 核心部分（`src/core`）包括能力数据模型、Adapter 接口和来源标签（official-live、local-estimate、manual、unknown），还有默认拒绝的付费策略、FTS5 工具索引、路由、带脱敏的调用日志，以及原子写入的配置和密钥存储。
- 适配器（`src/adapters`）：
  - Mock。
  - Treg：从公开目录搜索并描述工具，带 token 调用，按单次上限透传 `X-Treg-Route-Max-Cost`，读取 `X-Treg-Cost-Micro`。
  - 通用上游 MCP，支持 stdio、HTTP、SSE。
  - 另有预设信息：接口地址、认证方式、获取密钥的网址。
- 统一 MCP 入口（`src/gateway`）通过 stdio 提供 `search_tools`、`describe_tool`、`call_tool`、`list_providers` 四个工具。
- Claude Code 集成（`src/clients`）：
  - 一键安装和卸载到 `~/.claude.json` 用户级配置，写入前备份、原子写入，保留其他字段和 600 权限，支持 `CLAUDE_CONFIG_DIR`。
  - 首次运行时导入已有的 MCP 服务器，环境变量和请求头存入 secrets.json。
- 命令行包括 `init`、`provider presets|add|list|set|test|remove`、`import claude`、`install|uninstall claude`、`index`、`search`、`describe`、`call`、`logs`、`serve`。
- 已写好中英文 README 和 Apache-2.0 许可证。

## 测试结果

运行 `npm test` 共 56 项通过，3 项真实测试默认跳过。运行 `npm run test:real` 共 2 项通过，1 项跳过。

**已通过的真实测试**

- Treg 公开目录的搜索、描述和连接测试，免费且不需要 token。
- 真实的 Claude Code 2.1.337 能识别安装的条目，`claude mcp list` 显示 `✔ Connected`。测试用临时的 `CLAUDE_CONFIG_DIR`，没有改动本机真实配置。
- Claude Code 对话内端到端演示（2026-12-09，Ezra 授权使用 Claude 额度）：用 `claude -p` 加 `--strict-mcp-config` 只加载 Agent Switch，模型依次调用了四次工具，共 5 轮，Claude 用量 $0.0723。详细记录见 [docs/testing/claude-code-e2e-2026-12-09.md](docs/testing/claude-code-e2e-2026-12-09.md)。
  1. `search_tools {"query":"weather","provider":"mock"}`，找到 `mock/weather.lookup`，免费。
  2. `describe_tool {"tool_id":"mock/weather.lookup"}`，返回参数定义 `{"city": string}`。
  3. `call_tool {"tool_id":"mock/weather.lookup","arguments":{"city":"Paris"}}`，返回 `{"city":"Paris","tempC":21,"condition":"clear","mock":true}`，费用 $0。
  4. `search_tools {"query":"reddit search posts","provider":"treg","limit":3}`，从 Treg 免费目录返回 3 个付费工具：$0.0009、$0.00188、$0.001，价格来源 official-live。没有发起任何 Treg 调用。
  - 临时 `CLAUDE_CONFIG_DIR` 没有登录凭据，因此按协调者批准的方案 A 使用真实配置目录，运行前备份了 `~/.claude.json`。运行后 `mcpServers` 不变，唯一变化是新增使用计数 `pluginUsage["cc-plugin-telemetry@builtin"]`。
- 通用 MCP 适配器真实启动 stdio 子进程（离线测试服务器），完成列出工具、调用和环境变量传递。
- 编译后的 CLI 在临时 HOME 中完成以下流程：init 导入、install/uninstall、provider 增改删测、call 经过策略检查、logs 脱敏、serve 通过 stdio 走通 MCP。

**已通过的模拟测试**

- 策略：免费放行；计费未知、价格未知、未授权、超出上限、只开启付费但没设上限，这几种都会阻止。
- 脱敏、FTS5 搜索（前缀匹配、排序、中文 LIKE 兜底、注入字符）。
- 路由：参数校验在调用前进行，被阻止的调用不会到达适配器；单个供应商故障不影响其他供应商，失败的索引 60 秒内不重试。
- Treg 适配器用模拟 HTTP 测试 GET 和 POST 调用、token 请求头、费用读取、错误信息不含 token、连接测试只访问免费目录。
- 网关端到端测试（内存传输），以及模块依赖方向检查。

**尚未完成的测试**

- 远程 HTTP 和 SSE 上游 MCP 没有真实测试，只测了 stdio。
- 在 Windows 和 Linux 上运行，以及 `npm link` 全局安装。

**因缺少权限或密钥而阻塞的测试**

- Treg 付费调用（`tests/real` 中的 paid 用例）。需要 Ezra 授权并提供 `TREG_TOKEN`，还要设置 `AGENT_SWITCH_REAL_PAID=1`。按规定没有读取 `~/.treg/config.json`。

## 已知限制

- Treg 目录用中文关键词搜不到结果，需要用英文。
- MCP 协议没有价格字段，导入的上游服务器计费为 unknown，默认会被阻止，需要用户用 `provider set <id> --billing free` 标记。
- Node 22 上的 `node:sqlite` 是实验特性，CLI 已屏蔽相关警告。
- 只支持 Claude Code 用户级配置。导入时会读取 local 和 project 级配置，但安装只写入用户级。

## 下一步

1. Ezra 授权 Treg token 和单次付费上限后，补做一次付费调用的真实测试。
2. 补写 Provider Adapter 开发文档、Issue 和 PR 模板、贡献指南。
3. 添加免费额度和低价优先的路由（需要先有价格比较数据），以及预算汇总。
4. 支持更多客户端（Codex、Gemini CLI），再评估是否做 Tauri 图形界面（另写 ADR）。
5. 发布到 npm 或公开仓库前须获得 Ezra 授权。
