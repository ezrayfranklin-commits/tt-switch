# ADR-0003：支持 Codex 和 Pi 客户端

- 状态：已采纳
- 日期：2026-12-09
- 决策范围：`import`、`install`、`uninstall`、`restore` 支持 `codex` 和 `pi`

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

## 决定

1. **两个客户端都自己改文件，不调官方命令。** 理由：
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

## 影响

- 新增依赖 `@decimalturn/toml-patch`（MIT，无传递依赖）。
- `src/clients` 新增 `common.ts`（共享类型）、`codex.ts`、`pi.ts`、`index.ts`（客户端注册表），CLI 改为按客户端分派。新增客户端只需实现读取、安装、卸载并在 `index.ts` 注册。
- 只写用户级配置。项目级配置只读（导入用），和 Claude Code 一致。
- Pi 中同名的项目级条目会覆盖用户级条目，Agent Switch 不处理这种情况。
- 用户手动改坏的配置文件（TOML 或 JSON 解析失败）不会被改动，报错时不打印文件内容，避免泄露其他服务器的密钥。
