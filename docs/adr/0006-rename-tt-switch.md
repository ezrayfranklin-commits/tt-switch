# ADR-0006：项目改名为 TT Switch

- 状态：已采纳
- 日期：2026-12-11
- 决策人：Ezra（名称、短命令、bundle identifier、仓库名）；迁移方式和旧命令的去留由本 ADR 记录
- 决策范围：项目名、npm 包名、命令名、数据目录、环境变量、MCP 服务名、桌面 App 名称、bundle identifier、GitHub 仓库名，以及从 Every Free API 和更早的 Agent Switch 迁移的方式
- 取代：[ADR-0005](0005-rename-every-free-api.md) 的命名部分。ADR-0005 的迁移做法（复制不删、只迁移一次、旧变量带提示继续可用、安装时替换旧条目）原样沿用，只是多了一层旧名。

## 背景

项目在 2026-12-10 从 Agent Switch 改名为 Every Free API（ADR-0005）。同一天之后 Ezra 决定再改名为 **TT Switch**，命令和服务名用 `tt-switch`，短命令用 `ttsw`。不用 `tts`，因为它通常指 text-to-speech，很多机器上已经有同名命令。

改名前已经有用户数据和客户端配置：

- `~/.every-free-api/`（Ezra 本机已有，2026-12-10 创建），更早的机器上可能只有 `~/.agent-switch/`。两者里都有配置、密钥 `secrets.json`、日志库、备份和桌面 App 的固定副本 `bin/<旧名>`。
- Claude Code、Codex、Pi 里名为 `every-free-api` 或 `agent-switch` 的 MCP 条目。
- GitHub 仓库 `ezrayfranklin-commits/every-free-api`。

改名不能让这些失效，也不能删掉它们。

## 名称核对（2026-12-11）

| 项目 | 结果 |
|---|---|
| npm `tt-switch` | `npm view` 返回 404，未被占用 |
| npm `ttsw` | 404，未被占用 |
| Homebrew `tt-switch`、`ttsw` | 没有同名 formula |
| GitHub `ezrayfranklin-commits/tt-switch` | 不存在，可以改名 |
| 本机 PATH | 没有 `tt-switch`、`ttsw`、`every-free-api`、`efapi`、`agent-switch` 命令 |

没有注册域名、没有发布 npm 包、没有建 Release。

## 决定

### 1. 新名称

| 项目 | Agent Switch（ADR-0005 之前） | Every Free API（ADR-0005） | TT Switch（本 ADR） |
|---|---|---|---|
| npm 包名 | `agent-switch` | `every-free-api` | `tt-switch` |
| 命令 | `agent-switch` | `every-free-api`、`efapi` | `tt-switch`，短命令 `ttsw`（同一个入口文件） |
| 数据目录 | `~/.agent-switch` | `~/.every-free-api` | `~/.tt-switch` |
| 环境变量前缀 | `AGENT_SWITCH_` | `EVERY_FREE_API_` | `TT_SWITCH_`（`HOME`、`CLI`、`NODE`、`BIN`、`STANDALONE`、`REAL_TESTS`、`REAL_PAID`、`REAL_CONVERSATION`） |
| 日志库 | `agent-switch.db` | `every-free-api.db` | `tt-switch.db` |
| 客户端里的 MCP 服务名 | `agent-switch` | `every-free-api` | `tt-switch` |
| 客户端启动的固定副本 | `~/.agent-switch/bin/agent-switch` | `~/.every-free-api/bin/every-free-api` | `~/.tt-switch/bin/tt-switch` |
| MCP 服务器上报名、上游 MCP 客户端名、User-Agent、stderr 前缀 | `agent-switch` | `every-free-api` | `tt-switch` |
| 桌面 App | `Agent Switch.app` | `Every Free API.app` | `TT Switch.app` |
| bundle identifier | `dev.agentswitch.desktop` | `dev.everyfreeapi.desktop` | `dev.ttswitch.desktop` |
| 桌面 App 自带的 CLI（sidecar） | `agent-switch-aarch64-apple-darwin` | `every-free-api-aarch64-apple-darwin` | `tt-switch-aarch64-apple-darwin`（App 里是 `Contents/MacOS/tt-switch`） |
| Tauri 命令 | `agent_switch` | `every_free_api`、`every_free_api_stdin` | `tt_switch`、`tt_switch_stdin`（参数白名单不变） |
| Node 下载缓存 | `~/.cache/agent-switch-node` | `~/.cache/every-free-api-node` | `~/.cache/tt-switch-node`（旧缓存存在时直接改名沿用） |
| GitHub 仓库 | 无 | `ezrayfranklin-commits/every-free-api` | `ezrayfranklin-commits/tt-switch`（`gh repo rename`，旧地址由 GitHub 自动跳转） |

Rust 包名 `tauri-native` / `tauri_native_lib` 和桌面前端的 npm 包名 `desktop` 本来就不带项目名，不改。

### 2. 旧命令 `every-free-api`、`efapi` 不保留

`package.json` 的 `bin` 只留 `tt-switch` 和 `ttsw`，不把 `every-free-api`、`efapi` 留作过时别名。理由：

- npm 包从未发布，本机 PATH 上也没有这两个命令，没有人依赖它们。
- `install` 写进客户端配置的永远是绝对路径（Node 加 `dist/cli/index.js`，或数据目录里的固定副本），从不写命令名，所以去掉别名不会让任何客户端条目失效。
- 多留两个名字会让 `--help`、文档和 `npm link` 后的 PATH 都多出旧名，跟“对外只出现 TT Switch”冲突。

`import` 和 `clients` 仍然认得旧名：命令里带 `every-free-api`、`efapi` 或 `agent-switch` 加 `serve` 的条目仍被当成网关自己，不会被导入。

### 3. 迁移

和 ADR-0005 相同的做法，旧名按从新到旧的顺序找：先 Every Free API，再 Agent Switch。全部在 `src/core/fsutil.ts`（`LEGACY_NAMES`、`envSetting`、`prepareDataDir`）、`src/core/config.ts`（`dbPath`）、`src/clients/common.ts`（`LEGACY_SERVER_KEYS`、`isOwnEntry`）和桌面端 `bridge.rs`（`env_setting`）。

1. **数据目录**：没有设置任何数据目录变量、`~/.tt-switch` 不存在时，把 `~/.every-free-api`（没有就用 `~/.agent-switch`）复制到 `~/.tt-switch`，在 stderr 打印一行提示。两个旧目录都存在时只复制较新的 `~/.every-free-api`。旧目录不删不改。
   - `secrets.json` 跟着复制，权限保持 0600；新目录 0700。
   - 先复制到同级临时目录再改名，并发启动时只有一个进程生效。
   - 副本里的旧名日志库改名为 `tt-switch.db`（含 `-wal`、`-shm`），按 `every-free-api.db`、`agent-switch.db` 的顺序取第一个存在的。
   - 不复制 `bin/`，旧客户端条目指向的旧副本继续能用；重新 `install` 会在新目录写新副本。
   - 新目录已存在就什么都不做，只迁移一次。
2. **旧环境变量**：所有设置都按 `TT_SWITCH_*` → `EVERY_FREE_API_*` → `AGENT_SWITCH_*` 的顺序读（CLI 的 `envSetting`，桌面端的 `env_setting`，两边顺序一致，空值当作没设）。只用旧名设置数据目录时照常使用，并提示改用 `TT_SWITCH_HOME`；同时设置了新旧名时用新的，并提示旧的被忽略。`install` 把数据目录写进客户端配置时一律写成 `TT_SWITCH_HOME`。用户指定的目录里只有旧名日志库时继续用它，不新建空库。
3. **客户端条目**：Claude Code、Codex、Pi 的 `install` 写入 `tt-switch` 条目时，同一次写入里删掉 `every-free-api` 和 `agent-switch` 条目，写之前照常备份。没有新条目时，Codex、Pi 会沿用最新一个旧条目里用户加的其他键（如 `tool_timeout_sec`、`exposure`）。`uninstall` 新旧条目一起删。`clients` 和桌面 App 的客户端页会提示仍有旧条目的客户端。

### 4. 不改的

- 仓库所在文件夹 `~/agent-switch` 不改名：Orca 按这个路径登记了项目。
- ADR 0001–0005、`docs/PROJECT_BRIEF.md`、`docs/research/`、`docs/testing/` 和 `docs/design/0001-human-ux-revision.md` 是当时的记录，正文保持原样，开头的改名说明指向本 ADR。
- `apps/desktop/CREDITS.md` 的正文和 MIT 许可头不动；它的标题是“Credits”，不含项目名，所以整份文件没有改动。
- 对外文案（README、仓库描述、topics）不提 CC Switch。
- `docs/growth/` 只在本机，不进 Git。

## 后果

- 新 App（`dev.ttswitch.desktop`）在 macOS 看来是另一个 App。旧 App 的日志、缓存和网页存储不会带过来，深浅色设置要重选一次；首次打开要在“隐私与安全性”里点“仍要打开”。
- 新 App 启动时只更新 `~/.tt-switch/bin/tt-switch`。仍指向旧副本的客户端继续运行旧版本，直到重新安装。
- 数据目录复制之后新旧各自独立，之后对旧目录的修改不会同步过来。
- 已经配置为 `node <仓库>/dist/cli/index.js serve` 的客户端，下次启动网关就会触发复制（不删旧目录）。
- GitHub 改名后旧地址自动跳转，本机 `origin` 已改成新地址。
- 测试：`tests/integration/rename-migration.test.ts` 对两个旧名分别覆盖目录复制（只复制一次、不复制 `bin/`、旧目录不变、`secrets.json` 和权限、两个旧目录同时存在时的选择）、旧变量的读取顺序和提示、三个客户端的旧条目替换和删除（备份内容、额外键保留、新旧三个条目同时存在）和导入识别；`bridge.rs` 的 `env_settings_fall_back_to_old_names` 覆盖桌面端的变量顺序；桌面端 `pages.test.tsx` 覆盖客户端页的旧条目提示。
