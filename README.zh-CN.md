# TT Switch

[English](README.md) | 中文

**所有 API，免费优先。让 Agent 通过一个入口搜索和调用成千上万个工具，用最低的价格。**

想让 Claude Code、Codex 或 Pi 调用现实世界的工具 API，通常得给每个供应商单独配一个 MCP 服务器，各有各的密钥和价格，一大堆工具还挤占上下文。TT Switch 是给这三个客户端用的单个 MCP 服务器：它搜索并调用你配置的所有供应商的工具，免费的优先，没授权的付费调用一律拦下。

状态：v0.1，可在本地运行，尚未发布到 npm。原名 Every Free API（更早叫 Agent Switch），升级方法见 [从 Every Free API 或 Agent Switch 升级](#从-every-free-api-或-agent-switch-升级)。

## 功能

- 一个 MCP 入口，提供四个工具：`search_tools`、`describe_tool`、`call_tool`、`list_providers`
- 支持的供应商：[Treg](https://treg.to)、[Monid](https://monid.ai)、[o11](https://o11.ai)、[ToolRouter](https://toolrouter.com)、任意 MCP 服务器（stdio、HTTP、SSE），以及用于测试的 Mock。各平台对比见 [供应商对比](docs/research/provider-comparison.md)
- 可安装到 Claude Code、Codex（`~/.codex/config.toml`）和 Pi（`~/.pi/agent/mcp.json`）：写入前备份，原子写入，保留注释和你的其他服务器，`restore` 可恢复任意一份备份
- 可导入 Claude Code（首次运行时自动导入）、Codex、Pi 里已经配置的 MCP 服务器
- 付费调用默认阻止，价格未知或未授权的供应商不会产生费用
- 标准能力（`web.search`、`web.scrape`、`reddit.search`、`youtube.get_transcript`）：跨供应商比价，按固定规则选择供应商，策略有仅免费、免费优先、最低价和手动
- 全局预算上限；每次调用带请求 ID，重试不会重复扣费；只有只读工具会自动换供应商，并记录日志
- 本地运行，密钥只存在 `~/.tt-switch/secrets.json`（权限 600），不进入日志
- macOS 桌面应用（预览版，自带 Node）：不用终端就能添加供应商、填写 Key、开关工具、比价、安装到 Claude Code、Codex 和 Pi、查看日志和花费、设置预算和供应商顺序、导入导出配置。见 [桌面应用](#桌面应用macos预览版)

## 安装

需要 Node.js 22.13 或更高版本。[桌面应用](#安装应用)不需要 Node。

```bash
git clone https://github.com/ezrayfranklin-commits/tt-switch.git && cd tt-switch
npm install && npm run build && npm link   # 之后可直接使用 tt-switch 命令，以及等价的短命令 ttsw

tt-switch init                # 创建 ~/.tt-switch，导入 Claude Code 的 MCP 服务器
tt-switch install claude      # 写入 ~/.claude.json，写入前自动备份
tt-switch install codex       # 在 ~/.codex/config.toml 加入 [mcp_servers.tt-switch]
tt-switch install pi          # 写入 ~/.pi/agent/mcp.json
```

重启对应客户端后检查：

| 客户端 | 检查命令 | 应看到 |
| --- | --- | --- |
| Claude Code | `claude mcp list` | `tt-switch: ... ✔ Connected` |
| Codex | `codex mcp list` | `tt-switch ... enabled` |
| Pi | `pi mcp list` | `tt-switch: connected, 4 tools` |

每个客户端都支持 `uninstall`、`import` 和 `restore`：

```bash
tt-switch install codex --dry-run    # 只显示要写入的条目，不写文件
tt-switch uninstall pi               # 只删除 tt-switch 这一条，删除前备份
tt-switch import codex               # 把 Codex 的 MCP 服务器导入为供应商（标记为免费前不能调用）
tt-switch restore codex --list       # 列出 ~/.tt-switch/backups 里的备份，最新的在前
tt-switch restore codex              # 恢复最新一份备份，恢复前当前文件也会备份
```

条目里的 Node 用升级后仍有效的路径：Homebrew 装的 Node 写 `/opt/homebrew/bin/node`（或 `<前缀>/opt/<formula>/bin/node`），不写带版本号的 Cellar 目录，`brew upgrade` 后不用重装。其他方式装的 Node 保持原路径；用 nvm 等工具时可以加 `--node <路径>` 指定。旧版本写的条目重新运行一次 `install` 就会原位更新。

配置目录沿用各客户端自己的环境变量：`CLAUDE_CONFIG_DIR`、`CODEX_HOME`（目录须已存在）、`PI_CODING_AGENT_DIR`。安装只写用户级配置；`import --project <目录>` 还会读取项目级配置。TT Switch 自己改配置文件，不调用 `codex mcp add` 或 `pi mcp add`，因为这两个命令不备份，重装时还会丢掉你在条目上加的设置，详见 [ADR 0003](docs/adr/0003-codex-and-pi-clients.md)。

`ttsw` 和 `tt-switch` 是同一个命令，例如 `ttsw search reddit posts`。数据目录可以用 `TT_SWITCH_HOME` 改到别处。

### 从 Every Free API 或 Agent Switch 升级

项目在 2026-12-10 之前叫 Agent Switch，2026-12-11 之前叫 Every Free API。升级不会删除任何东西：

- 第一次运行时，会把 `~/.every-free-api`（没有的话用 `~/.agent-switch`）复制到 `~/.tt-switch`（配置、密钥、日志、备份；不复制旧的 `bin/` 副本），并在 stderr 打印一行提示。旧目录保持原样，确认没问题后可自行删除。
- `EVERY_FREE_API_HOME`、`AGENT_SWITCH_HOME` 以及其他 `EVERY_FREE_API_*`、`AGENT_SWITCH_*` 变量仍然有效，但会提示改用 `TT_SWITCH_*`。
- `tt-switch clients` 会列出仍有旧 `every-free-api` 或 `agent-switch` 条目的客户端。`tt-switch install <客户端>` 会把它换成 `tt-switch`（写入前备份，你在旧条目上加的设置会保留）；`uninstall` 会把新旧条目都删掉。
- 旧命令 `every-free-api` 和 `efapi` 已去掉，请改用 `tt-switch` 或 `ttsw`。客户端配置里从来不写这两个命令名，所以已有条目不受影响。

详见 [ADR 0006](docs/adr/0006-rename-tt-switch.md)。

## 使用

```bash
tt-switch provider presets                 # 查看接口地址、认证方式和获取密钥的网址
tt-switch provider add treg --key-stdin    # 粘贴 Treg token，也可设置环境变量 TREG_TOKEN
tt-switch provider add mcp --id fs --command npx --arg -y --arg @modelcontextprotocol/server-filesystem --arg ~/Documents
tt-switch provider list
tt-switch provider test treg               # 手动测试连接，不产生费用
tt-switch provider balance monid           # 查询账户余额（Monid、o11、ToolRouter），只读，不产生费用

tt-switch search reddit posts              # 与 Agent 使用同一套搜索
tt-switch logs                             # 最近的调用记录，参数已脱敏
```

付费调用需要按供应商单独开启：

```bash
tt-switch provider set treg --allow-paid --max-cost-usd 0.05   # 设置单次调用上限
tt-switch provider set fs --billing free                       # MCP 服务器默认计费未知，会被阻止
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

带 `-mcp` 的预设封装平台官方 MCP 服务器，只开放白名单里的工具，账户、密钥、充值和团队类工具一律隐藏。Monid 的 MCP 只支持 OAuth，tt-switch 暂不支持，所以 Monid 走 HTTP API。开启付费后，单次上限会传给平台（Monid 用 `maxCost`，o11 用 `maxCostMicros`）；未授权时传 0，平台只会执行免费调用。

### 标准能力和路由

标准能力指多个供应商都在卖、只是工具名不同的同一件事，例如 `reddit.search`。每个能力是 [registry/capabilities](registry/capabilities) 下的一个 JSON 文件，包含输入输出 Schema 和每个供应商的参数映射。只收录调用同一上游接口、参数一致，并且至少两家平台都提供的工具；只有一家平台提供的工具和看起来相似但被排除的工具，原因都写在 [registry/excluded.json](registry/excluded.json)。设计说明见 [ADR 0002](docs/adr/0002-capabilities-and-routing.md)。

```bash
tt-switch capabilities                         # 列出能力及各自的实现
tt-switch compare reddit.search                # 各供应商价格对比，不发起调用
tt-switch route web.search --strategy lowest-cost   # 会选哪个供应商，以及原因
tt-switch call web.search --args '{"query":"mcp"}' --request-id my-1   # 用同一个 ID 重试不会重复扣费

tt-switch strategy lowest-cost --order treg,o11    # 默认策略和供应商优先顺序
tt-switch budget set --max-per-call-usd 0.01 --max-total-usd 2 --window month
tt-switch budget                                   # 查看上限和当前周期已花费金额
```

| 策略 | 选择方式 |
| --- | --- |
| `free-only` | 只用免费工具 |
| `free-first`（默认） | 先用免费工具；没有可用的免费工具时，按价格从低到高使用已授权的付费工具（同价时按你设定的供应商顺序）。价格未知的不会被选中 |
| `lowest-cost` | 选已知价格最低的（同价时按你设定的供应商顺序）；价格未知的不会被选中 |
| `manual` | 只按你给的供应商顺序（`--provider a --provider b`，或 `strategy manual --order a,b`） |

每个价格都标明来源：`official-live`（官方实时）、`local-estimate`（本地估算）、`manual`（手动）或 `unknown`（未知）。没有配置密钥的供应商仍会出现在对比表里，标为“需要 Key”，但不会被调用。没有任何实现满足“两家平台都提供”的能力仍会列出，但标为不可路由，不会被调用。只读能力失败时会换下一个供应商，每次尝试都写入日志。有副作用的能力，或者结果状态未知的调用，不会自动换供应商。在 MCP 里，`search_tools` 会额外返回 `capabilities` 比价结果，`call_tool` 支持 `capability`、`strategy`、`providers` 和 `request_id` 参数。原来的 `供应商/工具` 调用方式不变。

之后可以直接对 Claude Code 说：“找一个能搜索 Reddit 的工具，查一下关于 MCP 的热门帖子。”

## 桌面应用（macOS，预览版）

`apps/desktop` 是 Tauri 2 + React + shadcn/ui 做的桌面应用，日常操作都能在界面里完成，不需要打开终端。

界面有中文和英文，默认跟随系统语言，可在设置里的「语言 / Language」切换。

![首页](docs/screenshots/01-home.png)

*首页：选一个平台（Treg、Monid、o11、ToolRouter 或其他 MCP 服务器），在顶部接入 Claude Code、Codex 或 Pi，也可以导入已有的 MCP。*

- **供应商：** 添加供应商（Treg、Monid 或自己的 MCP 服务器，也可以从 Claude Code、Codex、Pi 已有的 MCP 配置导入），填写或更换 Key，测试连接，查看余额，开启付费授权和单次上限，停用或删除供应商。保存过的 Key 只显示末几位。
- **工具与能力：** 搜索工具，按标准能力比价，查看当前策略选了哪家和原因，单独开关某个工具，免费工具可以直接试运行。
- **客户端：** 给 Claude Code、Codex、Pi 安装、卸载、从备份恢复。
- **日志与花费：** 本周期花费、调用次数、各供应商花费，本月每日调用次数或花费的图表，按结果、供应商和关键词筛选；点开一条记录可以看到被拦下的原因和对应的设置入口。
- **设置：** 路由策略，手动排列供应商顺序，一次调用最多尝试几个供应商，预算上限（可一键清空），导出配置到「下载」文件夹（不含 Key），从文件导入配置（先显示变化，导入前自动备份当前配置）。

界面通过命令行的 `--json` 输出工作，不另写业务逻辑。

![添加供应商](docs/screenshots/02-add-provider.png)

*添加供应商：填 MCP 地址和 API Key，再选免费还是付费（付费要设单次上限）。*

![工具与能力](docs/screenshots/02-tools-compare.png)

*工具与能力：按标准能力比价，看当前策略选了哪家。*

### 安装应用

应用里自带命令行核心和 Node 运行时，不需要另装 Node，也不需要装命令行版。目前只支持 Apple 芯片（M1 及以后）的 Mac，没有 Intel 版。安装后约 145 MB（zip 约 47 MB）。

1. 解压，把 `TT Switch.app` 拖进“应用程序”（`/Applications`）。
2. 打开它。第一次打开时 macOS 会拦下，提示“未打开‘TT Switch’。Apple 无法验证‘TT Switch’是否包含可能危害 Mac 安全或泄漏隐私的恶意软件”。用下面任一方法放行一次：
   - **系统设置：** 点“完成”，打开“系统设置 > 隐私与安全性”，往下翻到“安全性”，在“已阻止‘TT Switch’……”旁边点“仍要打开”，再在弹出的对话框里点“仍要打开”，输入密码或用触控 ID 确认。
   - **终端：**
     ```bash
     xattr -cr "/Applications/TT Switch.app"
     ```
     这条命令去掉浏览器给下载文件加的隔离属性（quarantine），之后正常双击打开。

原因：应用目前没有用 Apple 开发者证书签名，也没有经过 Apple 公证。Gatekeeper 只对签名并公证过的下载应用直接放行，其余的要你自己决定。请只对从本项目拿到的安装包这样做。背景见 [ADR 0004](docs/adr/0004-desktop-app.md) 第 4.6 节。

在应用里给 Claude Code、Codex 或 Pi 安装时，应用会把自带的命令行复制到 `~/.tt-switch/bin/tt-switch`，客户端配置指向这个副本，所以挪动或删除应用不会让客户端失效。打开新版应用时会顺带更新这个副本。要彻底移除，先在应用里卸载各客户端，再删除应用和 `~/.tt-switch/bin`。用过早先的 `Every Free API.app` 或 `Agent Switch.app` 的话可以把它删掉：新应用在 macOS 看来是另一个应用（`dev.ttswitch.desktop`），深浅色设置要重选一次；仍指向旧 `bin/` 副本的客户端，重新安装一次就会改用新副本。

### 自己构建

```bash
npm run build && cd apps/desktop && npm install
npm run tauri dev   # 开发模式：用仓库里的 dist/cli/index.js 和本机 Node
npm run app         # 打出带命令行核心的 TT Switch.app，在 src-tauri/target/release/bundle/macos/
```

更多截图见 [docs/screenshots](docs/screenshots)。详见 [apps/desktop/README.md](apps/desktop/README.md)、[ADR 0004](docs/adr/0004-desktop-app.md)、[开源组件清单](apps/desktop/CREDITS.md)。

## 开发

```bash
npm test            # 单元测试和集成测试，无需联网
npm run test:real   # 免费的真实测试：Treg、Monid、o11、ToolRouter 公开目录，实时比价，ToolRouter MCP 工具列表，
                    # 在临时配置目录中真实运行 claude mcp list、codex mcp list（另经 Codex app-server 调用一次工具）和 pi mcp list
TT_SWITCH_REAL_CONVERSATION=1 npm run test:real   # 另外用已登录的 Codex 和 Pi 各做一次简短对话，让模型调用 Mock 工具
                    # （会用掉账号额度；不改配置文件，测试前后比对哈希）
```

目录：`src/core`（数据模型、策略、索引、能力、路由规则、路由器）、`registry`（能力数据）、`src/adapters`、`src/gateway`（MCP 服务器）、`src/clients`（Claude Code、Codex、Pi 配置）、`src/cli`、`apps/desktop`（Tauri 界面）。详见 [docs/adr](docs/adr) 和 [PROJECT_STATUS.md](PROJECT_STATUS.md)。

## 许可证

Apache-2.0
