# ADR-0003：支持 Codex 和 Pi 客户端

> 改名说明：项目已于 2026-12-10 改名为 **Every Free API**（命令 `every-free-api` / `efapi`，数据目录 `~/.every-free-api`，环境变量 `EVERY_FREE_API_HOME`，MCP 服务名 `every-free-api`）。本文是改名前的记录，正文中的 Agent Switch、`agent-switch`、`~/.agent-switch`、`AGENT_SWITCH_HOME` 等保持原样。新旧名称对照和迁移方式见 [ADR-0005](0005-rename-every-free-api.md)。

- 状态：已采纳
- 日期：2026-12-09
- 决策范围：`import`、`install`、`uninstall`、`restore` 支持 `codex` 和 `pi`；三个客户端安装条目里的 Node 路径
- 决定人：Ezra，2026-12-09 确认第 1 条（自己改文件）和第 8 条（固定 Node 路径）

## 背景

v0.1 只能接入 Claude Code。Ezra 本机还在用 Codex 和 Pi，两者都支持 MCP，配置文件格式不同：

| 客户端 | 用户级配置 | 项目级配置 | 改目录的环境变量 | 格式 |
|---|---|---|---|---|
| Codex 0.174.0 | `~/.codex/config.toml` 的 `[mcp_servers.<名字>]` | `<项目>/.codex/config.toml`（仅信任的项目） | `CODEX_HOME`（目录必须已存在） | TOML，没有 `type` 字段，有 `url` 是 HTTP，否则是 stdio |
| Pi 1.8.0 | `~/.pi/agent/mcp.json` 的 `mcpServers` | `<项目>/.pi/mcp.json`（仅信任的项目） | `PI_CODING_AGENT_DIR` | 严格 JSON（不支持注释） |

来源：Codex 官方文档 https://developers.openai.com/codex/mcp（2026-12-09 查阅）；Pi 安装目录下的 `docs/mcp.md`、`docs/environment-variables.md`、`schemas/mcp.schema.json` 和 `dist/extensions/mcp/config.js`；CC Switch 的 `src-tauri/src/mcp/codex.rs`、`pi.rs`。

要回答两个问题：

1. 用官方命令（`codex mcp add/remove`、`pi mcp add/remove`）写配置，还是自己改文件？
2. 自己改 TOML 的话，用哪个库，怎样保证不丢注释、不丢其他服务器？

## 调研

### 官方命令的实测行为

全部在临时 `CODEX_HOME`、`PI_CODING_AGENT_DIR` 里测，没有碰真实配置。

| 检查项 | `codex mcp add/remove`（0.174.0） | `pi mcp add/remove`（1.8.0） |
|---|---|---|
| 其他服务器、注释、行尾注释 | 保留 | 保留其他服务器和未知字段（`$schema`、`autoEnableCodemode` 等）；JSON 本身没有注释 |
| 写入前备份 | 没有 | 没有 |
| 写入方式 | 写临时文件再替换，原子；但文件权限从 644 变成 600，并在 `CODEX_HOME` 里建 `tmp/` | 原地覆盖，不是原子写入 |
| 重复 add 同名服务器 | 整条替换，用户手加的 `tool_timeout_sec`、`enabled = false` 和注释都会丢 | 整条替换（提示 Replaced） |
| remove 不存在的服务器 | 退出码 0 | 退出码 1 |
| add 后 remove | 文本完全复原 | 按检测到的缩进重新序列化 |

另外，Codex 不会把父进程的环境变量全部传给 MCP 服务器。实测父进程设置 `FIXTURE_SECRET`，配置里不写 `env`，服务器收到的是 missing。所以用户自定义了 `AGENT_SWITCH_HOME` 时，必须把它写进条目的 `env`。

### TOML 库

| 库 | 许可 | 保留注释和格式 | 备注 |
|---|---|---|---|
| `@decimalturn/toml-patch` 3.3.5 | MIT | 是，`patch(原文, 新对象)` 只改动有差异的部分 | 无依赖，月下载约 63 万 |
| `smol-toml` | BSD-3 | 否，只能整体重写 | 解析快，常用 |
| `@iarna/toml` | ISC | 否 | 多年未更新 |
| `@ltd/j-toml` | LGPL-3.0 | 部分 | 许可不适合 |
| `@rainbowatcher/toml-edit-js` 0.6.5 | MIT | 是，封装 Rust `toml_edit` | WASM，用户少，版本早 |

### 安装条目里的 Node 路径

最初的安装条目用 `process.execPath`。Homebrew 下它是带版本号的真实路径，例如 `/opt/homebrew/Cellar/node@22/22.22.0/bin/node`，`brew upgrade` 后旧目录被删，三个客户端都会启动失败，只能重新 `install`。比较了两种固定写法：

| 写法 | 升级 Node 后 | 问题 |
|---|---|---|
| Homebrew 链接 `<前缀>/bin/node`（本机 `/opt/homebrew/bin/node`），没有就用 `<前缀>/opt/<formula>/bin/node` | 链接跟着 `brew upgrade` 和 `brew link` 走，仍可用 | 只对 Homebrew 装的 Node 有效 |
| `npm link` 出来的 `agent-switch` 命令 | 跟着 PATH 上第一个 `node` 走 | 脚本开头是 `#!/usr/bin/env node`，要靠客户端进程的 PATH 找 `node`。从程序坞启动的 macOS 图形程序（Codex App、Claude 桌面版）PATH 通常只有 `/usr/bin:/bin:/usr/sbin:/sbin`，找不到 Homebrew 的 Node；还要求用户多做一步全局安装（本机目前没有 `agent-switch` 命令），PATH 上的 `node` 也可能低于要求的 22.13 |

## 决定

1. **两个客户端都自己改文件，不调官方命令（已决定：Ezra，2026-12-09）。** 先备份再写。理由：
   - 官方命令都不备份，项目要求先备份、能恢复。
   - `codex mcp add` 重装时会丢掉用户在我们条目上加的设置，还会改文件权限。
   - `pi mcp add` 不是原子写入。
   - 不依赖用户本机装了哪个版本的 CLI，也能在 CLI 没装时 `--dry-run`。
   - 官方命令只用在真实测试里，验证客户端能读到、能连上我们写的条目。
2. **TOML 用 `@decimalturn/toml-patch`，锁定 3.3.5。** 首次安装时把 `[mcp_servers.agent-switch]` 作为独立表追加到文件末尾，和 `codex mcp add` 的写法一样，前面的内容一个字节都不动。之后更新用 `patch`，只改有变化的键，保留注释和用户加的键。每次写之前把结果再解析一遍，和预期的数据比对，不一致就拒绝写入。
3. **重装时保留用户的额外设置。** 只替换 `command`、`args`、`env`（以及 Pi 的传输字段），`tool_timeout_sec`、`exposure` 等用户自己加的键保留。内容没变就不写、不备份。
4. **写入流程与 Claude Code 一致**：读取，备份到 `~/.agent-switch/backups/`（带客户端标签，如 `codex-config.toml.<时间>.bak`，各保留最近 10 份），临时文件加改名的原子写入，保留原文件权限，新文件为 600。写入前若文件被别的程序改过，重读重算，最多 3 次。配置目录不存在时报错，不替用户创建（对应客户端没装）。
5. **新增 `restore <客户端>`**：默认恢复最新一份备份，`--list` 列出，`--from` 指定。恢复前把当前文件也备份一份，恢复本身可以撤销。
6. **导入**：读取用户级和（给了 `--project` 时）项目级配置。导入的服务器计费为 unknown，调用一律被阻止，需要 `provider set <id> --billing free`。Agent Switch 复现不了的条目跳过并说明原因：Codex 的 `bearer_token_env_var`、`env_http_headers`、`http_headers_helper`；Pi 的 OAuth、`${NAME}` 和 `!命令` 形式的变量展开。`enabled = false` 的服务器导入后也是停用状态。stdio 的 `cwd` 现在也会传给上游。
7. **安装条目带 `AGENT_SWITCH_HOME`**：只有用户设置了这个变量时才写进 `env`，原因见上面 Codex 的实测。
8. **Node 路径用 Homebrew 的固定链接（已决定：Ezra，2026-12-09）**，Claude Code、Codex、Pi 三家一样，由 `src/clients/node-path.ts` 的 `stableNodePath` 算出：
   - 当前 Node 的真实路径形如 `<前缀>/Cellar/<formula>/<版本>/bin/node` 时，依次检查 `<前缀>/bin/node` 和 `<前缀>/opt/<formula>/bin/node`，取第一个指向当前 Node 的。前缀从路径里算，Intel Mac 的 `/usr/local` 也适用。
   - 不是 Homebrew 装的，保持 `process.execPath`。官方安装包的 `/usr/local/bin/node` 本来就固定；nvm、fnm 这类按版本分目录的工具没有固定链接，可以用 `install <客户端> --node <路径>` 自己指定。
   - 选它而不是 `npm link` 的命令：绝对路径不依赖客户端的 PATH，图形程序启动的客户端也能用，也不需要额外的全局安装。
   - 已经装过旧条目的用户重新运行一次 `install`，条目会原位更新（保留用户加的键），之后升级 Node 不用再装。

## 影响

- 新增依赖 `@decimalturn/toml-patch`（MIT，无传递依赖）。
- `src/clients` 新增 `common.ts`（共享类型）、`codex.ts`、`pi.ts`、`index.ts`（客户端注册表），CLI 改为按客户端分派。新增客户端只需实现读取、安装、卸载并在 `index.ts` 注册。
- 只写用户级配置。项目级配置只读（导入用），和 Claude Code 一致。
- 如果用户 `brew unlink` 了 Node 又没链接别的版本，`<前缀>/bin/node` 会失效，需要重新 `install`。
- Pi 中同名的项目级条目会覆盖用户级条目，Agent Switch 不处理这种情况。
- 用户手动改坏的配置文件（TOML 或 JSON 解析失败）不会被改动，报错时不打印文件内容，避免泄露其他服务器的密钥。
