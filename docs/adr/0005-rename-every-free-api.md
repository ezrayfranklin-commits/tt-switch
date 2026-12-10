# ADR-0005：项目改名为 Every Free API

> 改名说明：项目已于 2026-12-11 再次改名为 **TT Switch**（命令 `tt-switch` / `ttsw`，数据目录 `~/.tt-switch`，环境变量 `TT_SWITCH_HOME`，MCP 服务名 `tt-switch`）。本文是改名前的记录，正文中的旧名（Agent Switch、Every Free API 及对应的命令、目录、环境变量）保持原样。新旧名称对照和迁移方式见 [ADR-0006](0006-rename-tt-switch.md)。

- 状态：已采纳；命名部分已被 [ADR-0006](0006-rename-tt-switch.md) 取代
- 日期：2026-12-10
- 决策人：Ezra（名称、标语、命令名）；迁移方式和 bundle identifier 由本 ADR 记录
- 决策范围：项目名、npm 包名、命令名、数据目录、环境变量、MCP 服务名、桌面 App 名称和 bundle identifier，以及从旧名 Agent Switch 迁移的方式

## 背景

项目原名 Agent Switch（任务书里是暂定名）。Ezra 在 2026-12-10 定名为 **Every Free API**：

- 英文标语：Every API, free first. One entry for your agents to search and call thousands of tools at the lowest cost.
- 中文标语：所有 API，免费优先。让 Agent 通过一个入口搜索和调用成千上万个工具，用最低的价格。

改名前已经有用户数据和客户端配置：`~/.agent-switch/`（配置、密钥、日志库、备份、桌面 App 的固定副本 `bin/agent-switch`），以及 Claude Code、Codex、Pi 里名为 `agent-switch` 的 MCP 条目。改名不能让这些失效，也不能删掉它们。

## 名称核对（2026-12-10）

| 项目 | 结果 |
|---|---|
| npm `every-free-api` | `npm view` 返回 404，未被占用 |
| npm `efapi` | 404，未被占用 |
| Homebrew `efapi` | 没有同名 formula |
| 本机 PATH | 没有 `every-free-api`、`efapi`、`agent-switch` 命令 |

没有注册域名、没有建 GitHub 仓库、没有发布 npm 包，这些需要 Ezra 另行决定。

## 决定

### 1. 新名称

| 项目 | 旧 | 新 |
|---|---|---|
| npm 包名、仓库名 | `agent-switch` | `every-free-api` |
| 命令 | `agent-switch` | `every-free-api`，短命令 `efapi`（同一个入口文件） |
| 数据目录 | `~/.agent-switch` | `~/.every-free-api` |
| 数据目录环境变量 | `AGENT_SWITCH_HOME` | `EVERY_FREE_API_HOME` |
| 日志库 | `agent-switch.db` | `every-free-api.db` |
| 客户端里的 MCP 服务名 | `agent-switch` | `every-free-api` |
| 客户端启动的固定副本 | `~/.agent-switch/bin/agent-switch` | `~/.every-free-api/bin/every-free-api` |
| MCP 服务器上报名、上游 MCP 客户端名 | `agent-switch` | `every-free-api` |
| HTTP User-Agent | `agent-switch/0.1` | `every-free-api/0.1` |
| stderr 日志前缀、工具结果里的元数据前缀 | `[agent-switch]` | `[every-free-api]` |
| 真实测试开关 | `AGENT_SWITCH_REAL_TESTS`、`AGENT_SWITCH_REAL_PAID` | `EVERY_FREE_API_REAL_TESTS`、`EVERY_FREE_API_REAL_PAID` |
| 桌面 App | `Agent Switch.app` | `Every Free API.app` |
| 桌面 App bundle identifier | `dev.agentswitch.desktop` | `dev.everyfreeapi.desktop` |
| 桌面 App 自带的 CLI（sidecar） | `Contents/MacOS/agent-switch` | `Contents/MacOS/every-free-api` |
| 桌面 App 调用 CLI 的 Tauri 命令 | `agent_switch` | `every_free_api` |
| 桌面 App 的开发用环境变量 | `AGENT_SWITCH_CLI`、`AGENT_SWITCH_NODE` | `EVERY_FREE_API_CLI`、`EVERY_FREE_API_NODE`（旧名仍可用） |

bundle identifier 选 `dev.everyfreeapi.desktop`：沿用旧的 `dev.<名称>.desktop` 格式，去掉连字符（反向域名里的连字符可用，但和旧格式保持一致更容易认）。`dev.` 不代表已经持有哪个域名；正式签名或上架前如果注册了域名，再按域名改。

### 2. 迁移

全部在 `src/core/fsutil.ts` 的 `prepareDataDir` 和三个客户端写入模块里，CLI 每次启动先运行 `prepareDataDir`，提示只写 stderr（`serve` 模式下 stdout 是 MCP 通道）。

1. **数据目录**：没有设置任何数据目录变量、`~/.agent-switch` 存在且 `~/.every-free-api` 不存在时，把旧目录复制到新目录，并在 stderr 打印一行提示。旧目录不删不改。
   - 先复制到同级临时目录再改名，同时启动的两个进程不会看到复制了一半的目录，只有一个生效。
   - `agent-switch.db`（及 `-wal`、`-shm`）在副本里改名为 `every-free-api.db`。
   - 不复制 `bin/`：旧客户端条目仍指向 `~/.agent-switch/bin/agent-switch`，它继续能用；重新 `install` 会在新目录写新副本。
   - 新目录已存在就什么都不做，所以只迁移一次。
2. **旧环境变量**：只设置了 `AGENT_SWITCH_HOME` 时照常使用，并提示改用 `EVERY_FREE_API_HOME`。两个都设置时用新的，并提示旧的被忽略。用户自己指定的目录里如果只有旧名日志库 `agent-switch.db`，继续用它，不新建空库。
3. **客户端条目**：`install` 写入 `every-free-api` 条目时，同一次写入里删掉旧的 `agent-switch` 条目（Codex、Pi 会保留旧条目里用户加的其他键，例如 `tool_timeout_sec`、`exposure`）。写之前照常备份。`uninstall` 同时删除新旧两个条目。`clients` 会列出仍有旧条目的客户端，桌面 App 的客户端页也会提示。
4. **导入**：`import` 把名为 `agent-switch` / `every-free-api`、或命令里带这两个名字（或 `efapi`）加 `serve` 的条目都当成网关自己，不导入。

### 3. 不改的

- 仓库所在文件夹 `~/agent-switch` 不改名：Orca 按这个路径登记了项目，改名会让正在运行的调度找不到仓库。发布时新建的 GitHub 仓库直接叫 `every-free-api`。
- `docs/research/` 和 ADR 0001–0004 是当时的记录，正文保持原样，只在开头加一行改名说明。
- `references/` 和所有 CC Switch 相关内容不动。

## 后果

- 旧的桌面 App（`dev.agentswitch.desktop`）和新 App 在 macOS 看来是两个不同的 App。旧 App 的日志、缓存和网页存储（`~/Library/Logs|Caches|WebKit/dev.agentswitch.desktop`）不会带过来，界面里的深浅色设置要重选一次。新 App 首次打开同样要在“隐私与安全性”里点“仍要打开”。
- 新 App 启动时只更新 `~/.every-free-api/bin/every-free-api`，不再更新旧的 `~/.agent-switch/bin/agent-switch`。仍指向旧副本的客户端继续运行旧版本，直到在新 App 或 CLI 里重新安装。
- 数据目录复制之后，新旧两份各自独立：之后在旧目录里的修改不会同步过来。
- 已经配置为 `node <仓库>/dist/cli/index.js serve` 的客户端，下次启动网关时就会触发数据目录复制（不删旧目录）。
- 测试：`tests/integration/rename-migration.test.ts` 覆盖目录复制（含只复制一次、不复制 `bin/`、旧目录不变、权限）、旧变量提示、三个客户端的旧条目替换和删除（含备份内容、额外键保留）、导入识别新旧名称；桌面端 `pages.test.tsx` 覆盖客户端页的旧条目提示。
