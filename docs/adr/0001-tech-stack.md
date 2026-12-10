# ADR-0001：v0.1 技术选型

> 改名说明：项目已于 2026-12-10 改名为 **Every Free API**（命令 `every-free-api` / `efapi`，数据目录 `~/.every-free-api`，环境变量 `EVERY_FREE_API_HOME`，MCP 服务名 `every-free-api`）。本文是改名前的记录，正文中的 Agent Switch、`agent-switch`、`~/.agent-switch`、`AGENT_SWITCH_HOME` 等保持原样。新旧名称对照和迁移方式见 [ADR-0005](0005-rename-every-free-api.md)。

- 状态：已采纳
- 日期：2026-12-09
- 决策范围：v0.1（只接 Claude Code，CLI + stdio MCP，无 GUI）

## 背景

v0.1 要做的事：用户装上一个 MCP（Agent Switch），就能在 Claude Code 里搜索并调用所有已配置供应商的工具。
需要的能力：stdio MCP Server、作为 MCP Client 连接上游 MCP Server（stdio / Streamable HTTP / SSE）、HTTP 调用供应商 API、本地 SQLite + 全文检索、CLI、跨平台（macOS / Windows / Linux）。
任务书候选是 Python 或 Rust 做核心、Tauri 做桌面端，并要求若选 Python sidecar 先验证打包可行性。

## 调研

| 候选 | 观察 | 来源 |
|---|---|---|
| CC Switch | v1.x 用 Electron + React + TS；v3.0.0 迁到 Tauri 2 + Rust，下载体积从约 80–100MB 降到约 3–7MB | `docs/research/cc-switch-history.md` |
| MCP 官方 TypeScript SDK `@modelcontextprotocol/sdk` | 1.32.2（2026-12-09 `npm view`），同时提供 Server 与 Client，含 stdio、Streamable HTTP、SSE 传输；Claude Code 本身就是 Node 程序 | `npm view @modelcontextprotocol/sdk` |
| Node 内置 `node:sqlite` | 本机 Node v22.22.0 自带 SQLite 3.54.1，实测 `CREATE VIRTUAL TABLE ... USING fts5` 可用；会打印 ExperimentalWarning | 本机实测 |
| `better-sqlite3` | 原生模块，需要预编译包或本地编译工具链，跨平台安装风险更高 | 经验判断，未实测 |
| Python + FastAPI sidecar | 需要随应用分发 Python 运行时（PyInstaller 等），Tauri sidecar 需每个平台单独打包；v0.1 没有 GUI，这些成本没有收益 | 任务书第十节要求先验证，本次未验证 |
| Rust 核心 | 体积小、与 Tauri 同语言；但 Rust MCP SDK 生态与 TS SDK 相比更新慢，开发速度慢，社区写适配器门槛高 | 判断，未实测 |

## 决策

1. **核心用 TypeScript（Node.js ≥ 22.13）**，单个 npm 包，模块化单体：
   - `src/core/`：数据模型、Adapter 接口、注册中心、搜索、策略、调用日志、密钥脱敏。不依赖任何适配器和界面。
   - `src/adapters/`：mock、treg、mcp（通用上游，`mcp-upstream.ts`）和预设、工厂（`index.ts`）。只依赖 `core`。
   - `src/gateway/`：统一 MCP Server（stdio）。
   - `src/cli/`：命令行和组装入口；`src/clients/`：Claude Code 配置读写与导入（`claude-code.ts`、`import.ts`）。
   - 测试里有一条依赖方向检查，`core` 不得 import `adapters`、`gateway`、`cli`。
2. **MCP 用官方 TS SDK**，Server 用低层 `Server` + 原始 JSON Schema，避免把 zod 版本绑进公开接口。
3. **存储用 `node:sqlite` + FTS5**，零原生依赖；中文等 FTS 分词不理想的查询回退到 `LIKE`。
4. **参数校验用 Ajv**（SDK 已依赖）。
5. **测试用 Vitest**。
6. **桌面 GUI 本阶段不做**。到 GUI 阶段优先评估 Tauri 2 + 本核心以 Node sidecar 或改为本地 HTTP 服务的方式运行；届时另写 ADR，并实测三平台打包。

## 理由

- 一个语言覆盖 Server、Client、CLI、测试，社区写适配器门槛最低。
- 官方 TS SDK 功能最全、跟进规范最快，上游 MCP Server 绝大多数也用它。
- 无原生依赖，`npm install` 在三平台的行为一致；Claude Code 用户本机基本都有 Node。
- 避免 Python sidecar 的运行时分发与进程管理问题。

## 代价与风险

- `node:sqlite` 在 Node 22 仍标为实验特性，API 可能变；已把它封装在 `src/core/storage.ts` 一处，必要时换成 `better-sqlite3`。
- 要求 Node ≥ 22.13（无需 `--experimental-sqlite` 标志的版本）。
- 将来做 GUI 时 Node 运行时会增加体积，需要在 GUI ADR 中重新评估。

## 与任务书的差异

任务书候选 Router Core 为 Python 或 Rust。本 ADR 选择 TypeScript，理由见上；Ezra 已表达同样倾向。
