# TT Switch 开发约定

项目原名 Agent Switch，2026-12-10 改名 Every Free API（[ADR-0005](docs/adr/0005-rename-every-free-api.md)），2026-12-11 再改名 TT Switch（[ADR-0006](docs/adr/0006-rename-tt-switch.md)）。仓库文件夹仍是 `agent-switch`，因为 Orca 按这个路径登记了项目。

完整需求见 [项目任务书](docs/PROJECT_BRIEF.md)。项目采用本地优先设计，让 Agent 通过统一 MCP 入口搜索和调用多个供应商的工具。

- 技术选型前先调研，记录来源和选型理由。核心调度、供应商适配器和用户界面保持独立。
- 未知价格或未经授权的付费调用必须阻止。仅通过明确授权的方式使用密钥，禁止扫描无关项目寻找密钥。
- 日志和 Git 仓库不得包含密钥。公开发布仓库前须获得授权。
- 为核心功能编写自动化测试，分别记录真实测试、模拟测试、待测和受阻项目。
- 每次开发后更新 PROJECT_STATUS.md，记录已完成工作、阻塞和下一步。

## 代码结构

- `src/core` 不得引用 `adapters`、`gateway`、`clients`、`cli` 或 MCP SDK，由 `tests/unit/architecture.test.ts` 检查。
- `src/adapters` 实现 `ProviderAdapter` 接口。新增供应商时在 `src/adapters/index.ts` 中添加预设和工厂分支。价格拿不到时标为 `unknown`，不要自己猜。
- `src/cli/runtime.ts` 是组装入口，负责把配置、适配器和路由连起来。
- 本地数据放在 `~/.tt-switch/`，测试时用 `TT_SWITCH_HOME` 指定临时目录。旧名 `~/.every-free-api`、`~/.agent-switch`、`EVERY_FREE_API_*`、`AGENT_SWITCH_*` 只在迁移代码和它的测试里出现。Claude Code 配置用 `CLAUDE_CONFIG_DIR` 指定临时目录，测试不得改动真实的 `~/.claude.json`。
- serve 模式下 stdout 是 MCP 通道，日志只能写 stderr，并且要经过 `redactString`。

## 命令

- `npm run build`、`npm test`（离线测试），以及 `npm run test:real`（只做免费的真实检查）。
- 付费真实测试需要同时设置 `TT_SWITCH_REAL_PAID=1` 和 `TREG_TOKEN`，且须 Ezra 事先授权。
