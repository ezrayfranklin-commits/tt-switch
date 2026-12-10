# CC Switch 发展历史调查

> 改名说明：项目已于 2026-12-10 改名为 **Every Free API**（命令 `every-free-api` / `efapi`，数据目录 `~/.every-free-api`，环境变量 `EVERY_FREE_API_HOME`，MCP 服务名 `every-free-api`）。本文是改名前的记录，正文中的 Agent Switch、`agent-switch`、`~/.agent-switch`、`AGENT_SWITCH_HOME` 等保持原样。新旧名称对照和迁移方式见 [ADR-0005](../adr/0005-rename-every-free-api.md)。

- 调查日期：2026-12-09
- 调查对象：<https://github.com/farion1231/cc-switch>
- 本地参考克隆：`references/cc-switch`（不进入本仓库，见 `.gitignore`），HEAD 为 `4dc4bdc63`（2026-12-07），共 4280 个提交。
- 资料来源：
  - `git log` / `git tag` / `git show <hash>:<file>`（下文所有短哈希均可在本地克隆中复现）。
  - `CHANGELOG.md`（取自 tag `v3.5.1` 的版本）。
  - 早期 `README.md`（取自提交 `e0a9c1ab4`、`72e34ab02`）。
  - GitHub REST API（`gh api repos/farion1231/cc-switch`、`.../releases`），只读，调查日期当天获取。
- 约定：查不到或无法核实的信息标为 **UNKNOWN**。

## 1. 首次提交

| 项目 | 内容 | 来源 |
|---|---|---|
| 首次提交 | `e0a9c1ab4`，2025-08-04 22:16 +0800，消息 `initial commit`，作者 farion1231 | `git log --reverse` |
| GitHub 仓库创建 | 2025-08-04T14:16:16Z（与首次提交同一天） | `gh api repos/farion1231/cc-switch` |
| 首次提交规模 | 20 个文件，1127 行；Electron 主进程 + React 渲染进程 | `git show --stat e0a9c1ab4` |
| 版本号 | `package.json` 中 `1.0.0`，描述「Claude Code 供应商切换工具」 | `git show e0a9c1ab4:package.json` |
| 协议 | `package.json` 写 MIT；独立 `LICENSE` 文件在 v3.0.0 时存在（`MIT License, Copyright (c) 2025 Jason Young`） | `git show v3.0.0:LICENSE` |

首次提交解决的具体需求：在多家 Claude Code 兼容供应商（Anthropic 官方、OpenRouter 等）之间一键切换，而不是手动编辑 `~/.claude/settings.json`。
首版 `switchProvider()` 直接改写 `~/.claude/settings.json` 中的 `api.baseURL/apiKey/model` 字段（`src/main/services.ts`），首版还带一个对 `/v1/messages` 发 1 token 请求的状态检测（`checkProviderStatus`）。

首版 README 功能列表（`e0a9c1ab4:README.md`）：一键切换、实时监控供应商状态、添加自定义供应商、图形界面、安全存储 API 密钥。

## 2. 第一周（v1.0.x → v2.0.0，Electron）

v1.0.x 没有 git tag，版本号取自 `package.json` 的修改历史（`git log -G'"version"' -- package.json`）。

| 日期 | 版本 | 关键提交 | 做了什么 |
|---|---|---|---|
| 08-04 | 1.0.0 | `e0a9c1ab4` | 初版：供应商列表、添加供应商、切换、状态检测 |
| 08-05 | — | `7ffd03e03` | 编辑供应商、密码显示切换 |
| 08-05 | — | `c5720fa41` → `687882d5c` → `c74069ba5` → `671f9b34e` → `ca5035696` | 先把自动状态检测改成手动，再增强，再「清理复杂逻辑」，再临时禁用，最后 **「移除状态检测功能，专注核心切换功能」** |
| 08-06 | — | `48dcb23ea`、`3bd65c2ac` | 用 Modal 替换 alert，随后又「简化过度设计，恢复原生弹窗」 |
| 08-06 | — | `71a8fd166` | 供应商增加官网地址字段 |
| 08-06 | 1.0.5 | `76eeae3b7`、`eecfcdf40` | GitHub Actions 自动构建发布（Windows NSIS / 便携版、macOS zip、Linux AppImage） |
| 08-07 | 1.0.7 / 1.0.8 | `084a22872`、`edc203a10` | 用原生 JSON 存储替换 `electron-store`；数据放 `~/.cc-switch/config.json` |
| 08-07 | — | `c268f962a` | 重大重构：从「改字段」改为「整份 `settings.json` 切换」（每个供应商一个 `settings-<name>.json`，切换时重命名），并加入「导入当前配置」，避免首次使用丢配置 |
| 08-07 | — | `9541970d1`、`0cfd65cb9` | 首次启动：列表为空时自动导入当前配置并设为默认供应商 |
| 08-07 | — | `100b3f6e2` | 「禁止 Claude Code 签名」开关（同步 `includeCoAuthoredBy`） |
| 08-08 | — | `fe71373e7` | 抽出预设供应商（`providerPresets.ts`：智谱 GLM、千问 Qwen-Coder、PackyCode、AnyRouter），预设包含 `ANTHROPIC_BASE_URL` 与官网 |
| 08-08 | 2.0.0 | `8d5d2841e` | 版本号升到 2.0.0 |

第一周统计：`e0a9c1ab4..d5000ae30` 44 个提交（到 1.0.8），`d5000ae30..8d5d2841e` 17 个提交（到 2.0.0）。

第一周的产品取舍（来自提交消息，不是推测）：

1. 只服务 Claude Code 一个 Agent。
2. 只做一个动作：切换供应商。
3. 做过状态检测，一天内删掉（`ca5035696`），理由写在提交消息里：「专注核心切换功能」。
4. 做过 Modal 化，随后撤回（`3bd65c2ac`：「简化过度设计」）。
5. 预设供应商从第一周末才出现，预设 = 接口地址 + 认证字段占位 + 官网链接。
6. 首次运行自动导入用户已有配置，降低上手门槛。

v2.0.0 时的 README（`72e34ab02:README.md`）只有：功能 4 行、下载安装（Windows 安装版/便携版、macOS zip、Linux AppImage）、使用说明 4 步、开发命令、技术栈、项目结构。

## 3. v2.0.x → v3.5（逐版本）

日期取 GitHub Release 发布时间（UTC）；无 Release 的取 tag/提交日期。功能取自 `CHANGELOG.md@v3.5.1` 与提交消息。

| 版本 | 日期 | 提交数（与上一版之间） | 做了什么 | 来源 |
|---|---|---|---|---|
| 2.0.1 | 2025-08-10（提交） | 5 | Electron 升级到 ^32.3.3；macOS 隐藏标题栏拖拽修复；圆角图标；mac 仅 Intel 构建（`9b4968fdf`） | `6355796a4`、`65a660fcd` |
| 2.0.2 | UNKNOWN | — | `package.json` 历史中没有 2.0.2，无 tag、无 Release | `git log -G'"version"'` |
| 2.0.3 | Release 2025-08-22 | 7 | DeepSeek v3.1 预设、预设选中态、API Key 快速输入 | `3097894d3`、`0c7043154`、`654a4745d` |
| 3.0.0 | tag 2025-08-29（PR #2 `tauri-migration` 合并） | 53 | **Electron → Tauri 2.0 全量重写**，Rust 后端，CSP，移除 shell 插件；CHANGELOG 称体积减少 90%（约 150MB → 约 15MB） | `b64b86f3c`、CHANGELOG 3.0.0 |
| 3.0.1 | Release 2025-08-29 | — | 3.0.0 之后的修正版（v3.0.0 没有 GitHub Release，API 返回 404） | `gh api .../releases/tags/v3.0.0` |
| 3.1.0 | Release 2025-09-01 | 23 | **新增 Codex 支持**（`auth.json` + `config.toml`），App 切换器，配置结构 v1→v2 自动迁移并备份 | CHANGELOG 3.1.0 |
| 3.1.1 | 2025-09-03 | — | Codex 默认 `config.toml` 修正 | CHANGELOG 3.1.1 |
| 3.1.2 | 2025-09-11 | — | CHANGELOG 无条目；UNKNOWN（需逐条看提交） | — |
| 3.2.0 | 2025-09-13 | 93 | 系统托盘切换、Tauri Updater 自动更新、单一配置源、Codex 两文件原子写入并可回滚、Tailwind v4 | CHANGELOG 3.2.0 |
| 3.3.0 | 2025-09-22 | 57 | VS Code 同步（3.4 又移除）、Codex 向导加 API Key 申请链接、公共配置片段 | CHANGELOG 3.3.0 |
| 3.3.1 | 2025-09-22 | — | CHANGELOG 无条目；UNKNOWN | — |
| 3.4.0 | 2025-10-02 | 25 | i18n（中文默认、英文回退）、Claude 插件同步、预设增加 API Key 申请链接、便携模式、单实例 | CHANGELOG 3.4.0 |
| 3.5.0 | 2025-10-13 | 62 | **MCP 管理**（读写 `~/.claude.json` 的 `mcpServers`，stdio/http，模板，开关，原子写入）、配置导入导出（保留最近 10 份备份）、端点测速 | CHANGELOG 3.5.0（文件内日期误写为 2025-01-15，以 tag 日期为准） |
| 3.5.1 | 2025-10-14 | 7 | CHANGELOG 无独立条目；UNKNOWN | — |

3.5.1 之后到当前（v3.19.x，2026-12）还有大量版本，超出本次范围，未逐版调查。

## 4. 技术栈变化

| 阶段 | 技术栈 | 安装包体积（实测 Release 资产） | 来源 |
|---|---|---|---|
| v1.0.0–v2.0.3 | Electron 28→32、React 18、TypeScript、Vite；`electron-store`（1.0.8 起改为原生 JSON） | v2.0.3：mac zip 100.3MB，AppImage 85.2MB，Windows 安装版 81.0MB | `e0a9c1ab4:package.json`；`gh api .../releases/tags/v2.0.3` |
| v3.0.0 起 | Tauri 2.8、Rust 后端、React 18、TypeScript、Vite | v3.0.1：mac zip 7.1MB，msi 3.1MB，便携 zip 2.8MB，deb 4.1MB | CHANGELOG 3.0.0；`gh api .../releases/tags/v3.0.1` |

CHANGELOG 写的「约 150MB → 约 15MB」口径未说明（安装后体积还是下载体积），按 Release 资产实测，下载体积从约 80–100MB 降到约 3–7MB。

## 5. 增长与社区

| 项目 | 内容 | 来源 |
|---|---|---|
| 当前 Star | 160,067（2026-12-09） | `gh api repos/farion1231/cc-switch` |
| 当前 Fork | 10,428 | 同上 |
| Star 历史曲线 | UNKNOWN（本次未抓取 stargazers 时间序列） | — |
| 第一个外部 PR | UNKNOWN（PR #2 为作者自己的 tauri-migration 分支） | `b64b86f3c` |
| 商业化方式 | UNKNOWN（本次只看了 git 历史，未调查赞助/合作页面） | — |
| 供应商接入机制 | 预设文件（v2.0.0 `src/renderer/config/providerPresets.ts`），后续加入 API Key 申请链接（3.3/3.4） | 见上表 |

## 6. 对 Agent Switch 的对应

| CC Switch 做法 | Agent Switch v0.1 对应 |
|---|---|
| 只服务 Claude Code | 只接 Claude Code（写入 `~/.claude.json` 用户级 `mcpServers`） |
| 一个核心动作：切换供应商 | 一个核心动作：装一个 MCP，搜索并调用所有已配置供应商的工具 |
| 删掉自动状态检测 | 不做自动健康轮询；只提供手动 `provider test` |
| 撤回过度设计（Modal） | 不做 GUI；CLI + stdio MCP |
| 预设：接口地址 + 认证字段 + 官网（3.4 加 Key 申请链接） | 预设：接口地址、认证方式、申请 Key 链接（Mock / Treg / 通用 MCP） |
| 首次启动导入已有配置 | `init` / `import claude`：把 Claude Code 已有的 MCP Server 导入为上游 |
| 本地 `~/.cc-switch/config.json`，无隐私风险 | 本地 `~/.agent-switch/`，密钥单独存放（0600），不上传 |
| 改配置前备份、原子写入（3.2/3.5） | 写 `~/.claude.json` 前备份到 `~/.agent-switch/backups/`，临时文件 + rename |
| Electron 体积大，3.0 换 Tauri | v0.1 无 GUI，Node CLI；GUI 阶段再评估 Tauri（见 ADR-0001） |
| 3.1 才加第二个 Agent（Codex） | Codex/Pi/Hermes 留到 v0.1 之后 |
| 3.5 才做 MCP 管理 | 我们从第一天就以 MCP 为核心，但只做聚合，不做 MCP 配置管理器 |
