# TT Switch 项目状态

更新于 2026-12-11（桌面界面新增英文，见下方「桌面界面中英文」一节；项目从 Every Free API 改名为 TT Switch，见下方「改名为 TT Switch」和 [ADR 0006](docs/adr/0006-rename-tt-switch.md)；桌面界面按普通用户简化，见下方「桌面界面简化」一节；2026-12-10 新增「其他供应商」简单表单，见下方同名一节；桌面界面改成 CC Switch 样式，见下方同名一节；项目从 Agent Switch 改名为 Every Free API，见下方“改名”和 [ADR 0005](docs/adr/0005-rename-every-free-api.md)）。v0.1 已能在本地运行。下面各节按时间倒序记录，带日期的旧记录保留当时的名字（Agent Switch、Every Free API）。

## 英文 README 截图（2026-12-11，第 80 项）

- `README.md`「Desktop app」一节改用英文界面截图：`docs/screenshots/en-01-home.png`（Treg、Monid、o11、ToolRouter 卡片，三个客户端已接入）、`en-02-add-provider.png`（Monid 预设和 API Key 输入框）、`en-03-tools-compare.png`（Reddit 搜索比价）、`en-04-logs.png`（日志与花费、每日调用图）。`README.zh-CN.md` 和中文截图不变。
- 拍法：`screenshots.py --en-readme` 用临时目录和假 Key，桥接对 `provider balance` / `provider test` 回假余额，比价页里假 Key 查不到的 Monid、o11 行按同一上游的 Treg 标价加价补成可调用（示意价格）；日志是写进临时库的演示行。每张加浅色 macOS 窗口边框，缩到 1600 宽。脚本检查画面无中文、无假 Key。

## 桌面界面中英文（2026-12-11）

Ezra 批准（Orca 第 77 项）。桌面界面加了英文，中文文字一字不改。

- 做法：照 CC Switch `src/i18n/`（MIT）用 i18next + react-i18next，文件 `apps/desktop/src/i18n/index.ts`、`languages.ts`、`locales/zh.json`、`locales/en.json`，移植的文件带来源说明，`CREDITS.md` 已补。语言列表直接从 `locales/` 里的文件生成，每个文件自带 `meta.name`（选择器里显示的名字）和 `meta.locale`（给 Intl 用），所以加一种语言只要多放一个 JSON。
- 文字：页面、组件、按钮、提示、对话框、空状态、aria-label、占位符、拦截原因和修复建议、图表图例、命令面板全部改为按键取文字，zh 669 个键，en 685 个（英文复数多出 `_one` / `_other`）。迁移前非测试代码有 633 行含中文，现在是 0（`src/test` 和测试文件除外）。金额、数字、日期改用 `src/lib/format.ts` 里按当前语言的 Intl。产品名（TT Switch、Treg、Monid、o11、ToolRouter、Claude Code、Codex、Pi、MCP、API Key）不翻译。Rust 端没有给用户看的中文，窗口标题仍是 “TT Switch”。
- 语言选择：默认看 `navigator.languages`，zh 开头用中文，其他用英文。设置页外观下方新增「语言 / Language」（shadcn Select：跟随系统 / System、中文、English），存在 localStorage `tt-switch.language`（选跟随系统时删除），立即生效并更新 `<html lang>`。
- 英文布局：1280x820 下逐屏检查，没有被截断或超出窗口的文字（截图脚本自动查，再人工看图）。调整：设置页「一次调用最多尝试」下拉从 `w-32` 加宽到 `w-36`；日志页概览卡的英文统计加冒号（“Budget: No limit”）。
- 截图：`screenshots.py --i18n` 用临时目录跑两种语言，按 locale 文件里的键找按钮，所以同一流程两种语言都能点；存为 `docs/design/assets/i18n-{zh,en}-01…08-*.png`（空首页、Treg 添加页、其他供应商添加页、卡片列表、工具、日志、设置、语言下拉）。假 Key 泄漏检查 0。
- README 截图没换：现有 `docs/screenshots/01-home.png`、`02-add-provider.png` 是带 macOS 窗口边框的深色原生窗口截图，无头浏览器拍不出同样效果，要拍原生窗口得在前台启动 App，这次不做。
- App：重建 arm64 `target/release/bundle/macos/TT Switch.app`（145 MB，签名校验通过），`target/aarch64-apple-darwin/` 下没有 `.app`。没有启动 App。

测试（2026-12-11，临时 HOME 和数据目录）：桌面端 Vitest 98 项通过（新增 `src/i18n/i18n.test.tsx` 10 项：系统语言识别 zh-CN→zh、en-US / fr→en，保存和清除选择、`<html lang>`，zh / en 键和占位符一致，代码里写死的键都存在，非测试代码没有中文，设置页切换语言后界面变成英文），测试环境固定中文，原有中文断言不变。`tsc -b`、ESLint 无报错，`npm run build` 通过。根目录 `npm test` 221 项通过、20 项跳过，`cargo test` 8 项通过。

## 改名为 TT Switch（2026-12-11）

Ezra 定名 **TT Switch**，短命令 `ttsw`（不用 `tts`：它通常指文字转语音，很多机器上已有同名命令）。决定和理由见 [ADR 0006](docs/adr/0006-rename-tt-switch.md)。

- 名称：npm 包、命令和客户端里的 MCP 服务名 `tt-switch`，短命令 `ttsw`，数据目录 `~/.tt-switch`，环境变量 `TT_SWITCH_*`，日志库 `tt-switch.db`，固定副本 `~/.tt-switch/bin/tt-switch`。桌面 App `TT Switch.app`，bundle identifier `dev.ttswitch.desktop`，sidecar `tt-switch-aarch64-apple-darwin`（App 内 `Contents/MacOS/tt-switch`），Tauri 命令 `tt_switch`、`tt_switch_stdin`（白名单不变）。GitHub 仓库 `ezrayfranklin-commits/tt-switch`（由 `every-free-api` 改名，旧地址自动跳转）。
- 旧命令 `every-free-api`、`efapi` 不再保留：包没发布过，客户端条目写的是绝对路径不是命令名，所以没人依赖它们；`isOwnEntry` 仍认得旧名。
- 迁移（`src/core/fsutil.ts`）：没设数据目录变量且 `~/.tt-switch` 不存在时，复制 `~/.every-free-api`，没有的话复制 `~/.agent-switch`（不复制 `bin/`，最新的旧日志库改名为 `tt-switch.db*`，含 `secrets.json`，新目录 0700），旧目录不动。环境变量统一走 `envSetting`：`TT_SWITCH_*`，再 `EVERY_FREE_API_*`，再 `AGENT_SWITCH_*`，用旧名时 stderr 提示；Rust 桥接的 `env_setting` 顺序相同。
- 客户端：`install` 写 `tt-switch` 条目，同时删掉 `every-free-api` 和 `agent-switch` 条目（写前备份，Codex、Pi 保留旧条目里用户加的键）；`uninstall` 三个都删。
- 不改的：Cargo 包 `tauri-native`、桌面端 npm 包 `desktop`（通用名，不含项目名）；仓库文件夹 `~/agent-switch`（Orca 按这个路径登记）；历史 ADR 0001–0005、`docs/research/`、`docs/testing/`、`docs/design/0001`、`docs/PROJECT_BRIEF.md` 正文，只在开头加改名说明。
- 截图：`docs/screenshots/` 已用无头 Chrome 加真实 CLI 重拍（Mock 演示目录），顶栏显示 TT Switch。
- App：重建 sidecar 和 arm64 `TT Switch.app`（145 MB），删除旧的 `Every Free API.app`、旧 `.dmg` 和旧 sidecar；`mdfind` 只找到 `target/release/bundle/macos/TT Switch.app`。
- 本机旧数据（只查看，未改动）：`~/.every-free-api`、`~/.agent-switch` 都在；真实 HOME 里没有 `~/.tt-switch`，Ezra 下次运行 CLI 时会自动从 `~/.every-free-api` 复制。

测试（2026-12-11，全部用临时 HOME、数据目录和客户端配置目录）：`npm test` 221 项通过，20 项真实测试默认跳过（`tests/integration/rename-migration.test.ts` 改写为覆盖两个旧名）。`npm run test:real` 17 项通过，3 项跳过（Treg 付费、两项真实对话）。打好的 `TT Switch.app` 里的 sidecar 跑 `tests/real/standalone.test.ts` 6 项通过。桌面端 Vitest 88 项、`tsc -b`、ESLint 无报错；Rust `cargo test --lib` 8 项（新增环境变量三级回退）。真实检查：`.app` 里的 CLI 在 `env -i PATH=/usr/bin:/bin` 和临时 HOME 下，从预先放的 `~/.every-free-api`（含 `secrets.json`、`every-free-api.db`、`bin/`）复制到 `~/.tt-switch`，`secrets.json` 保持 0600，`bin/` 没复制；`clients` 提示旧条目；`install claude` 把 `every-free-api` 换成 `tt-switch`，指向 `~/.tt-switch/bin/tt-switch` 并写了备份；`EVERY_FREE_API_HOME` 打印弃用提示。没有启动 App 窗口。

## 改名为 Every Free API（2026-12-10）

2026-12-11 已再次改名为 TT Switch，本节保留当时的记录。Ezra 定名 **Every Free API**。英文标语 “Every API, free first. One entry for your agents to search and call thousands of tools at the lowest cost.”，中文标语“所有 API，免费优先。让 Agent 通过一个入口搜索和调用成千上万个工具，用最低的价格。”

- 名称：npm 包 `every-free-api`，命令 `every-free-api` 和短命令 `efapi`，数据目录 `~/.every-free-api`，环境变量 `EVERY_FREE_API_HOME`，客户端里的 MCP 服务名 `every-free-api`，固定副本 `~/.every-free-api/bin/every-free-api`，日志库 `every-free-api.db`，MCP 服务器上报名、User-Agent（`every-free-api/0.1`）和日志前缀 `[every-free-api]`，真实测试开关 `EVERY_FREE_API_REAL_*`。
- 桌面 App：`Every Free API.app`，bundle identifier 从 `dev.agentswitch.desktop` 改为 `dev.everyfreeapi.desktop`，sidecar `Contents/MacOS/every-free-api`，Tauri 命令 `every_free_api`，`EVERY_FREE_API_CLI`、`EVERY_FREE_API_NODE`（旧名仍读）。
- 迁移（`src/core/fsutil.ts` 的 `prepareDataDir`，CLI 启动时运行）：没设数据目录变量、`~/.agent-switch` 存在且 `~/.every-free-api` 不存在时，复制旧目录（不复制 `bin/`，`agent-switch.db*` 改名为 `every-free-api.db*`，先复制到临时目录再改名），stderr 打一行提示，旧目录不动。只设 `AGENT_SWITCH_HOME` 时照用并提示已弃用，两个都设时用新的并提示旧的被忽略。指定目录里只有旧名日志库时继续用旧库。
- 客户端：`install` 写 `every-free-api` 条目时删除旧的 `agent-switch` 条目（写前备份，Codex、Pi 保留旧条目里用户加的键），`uninstall` 新旧都删，`clients` 和桌面客户端页提示仍有旧条目的客户端，`import` 不会把旧名条目当成上游导入。
- 文档：README（中英文，含标语和“从 Agent Switch 升级”）、`apps/desktop/README.md`、`AGENTS.md`、截图已重拍；ADR 0001–0004、`docs/research/`、`docs/testing/`、`docs/PROJECT_BRIEF.md` 正文不改，开头加了改名说明。
- 仓库文件夹仍是 `~/agent-switch`：Orca 按这个路径登记了项目，改了会让调度找不到仓库。
- 本机旧数据（只查看，未改动）：`~/.agent-switch/` 里有 `agent-switch.db`（2026-12-09）；旧 App 留下的 `~/Library/Caches|Logs|WebKit/dev.agentswitch.desktop`。真实 HOME 里还没有 `~/.every-free-api`，Ezra 下次运行 CLI 时会自动复制。

## 人用体验改造第一阶段（2026-12-10）

按 [设计 0001](docs/design/0001-human-ux-revision.md) 第 8 节第一阶段，补齐桌面界面要用的写接口和安全传参。桌面页面没有改，留给第二阶段。§9 的决定都按推荐选项：Key 继续放 `secrets.json`（0600）或环境变量，不接 Keychain；Key 只写不读，界面只显示尾号。

- 核心（`src/core`）：
  - `ProviderConfig.toolPolicy`（`all`、`allowlist`、`denylist`）按工具开关。被关掉的工具在 `search` 里不出现（`includeDisabled` 时保留并标 `enabled: false`），`call` 返回 `disabled_by_user`，`routing` 候选状态“已关闭”，提示里给出恢复命令。
  - `getSecretHint` 只返回 `••••` 加后 4 位（不足 8 位只给 `••••`），同时把原值登记给脱敏；`secretSource` 返回 `none|store|env`。
  - `testConnection` 返回结构化 `status`：`ok`、`warning_no_key`（目录通但没有 Key）、`auth_failed`（401）、`network_error`，另带 `keyChecked` 和 `balanceUsd`。
  - `storage.callSummary`（按供应商、按天统计次数和花费）和 `listProviderTools`。
  - 缺 Key 的提示改成 `every-free-api provider set <id> --key-stdin`（原来提示的 `provider add` 会因 ID 已存在失败）。
- Treg：余额 `GET /orgs` 取第一个组织，再 `GET /orgs/{id}/balance?limit=1`，只读整数 `*_micro` 字段（`balance_micro`、`available_micro`、`spendable_micro`，顶层或 `.balance` 下），不用展示用的美元字段；字段找不到时报错，不猜。连接测试在目录搜索之后用 `/orgs` 验证 Key，401 判为 `auth_failed`；`/orgs` 成功但余额读失败时仍算 Key 有效，`balanceUsd: null`。两个接口都免费，只读。
- CLI（`src/cli/main.ts`、`src/cli/provider-ops.ts`），JSON 结构按设计 §6.2：
  - `provider add --json`（新增 `--allow-paid`、`--max-cost-usd`、`--secrets-stdin`）、`provider set --json`（新增 `--name`、`--endpoint`、`--key-stdin`、`--key-env`、`--clear-key`、`--secrets-stdin`、`--tool-mode`、`--disable-tool`、`--enable-tool`、`--clear-tool-rules`）、`provider remove --json`、`provider tools <id> [--refresh] --json`。改 Key 时删掉旧的存储 Key；环境变量名先校验。
  - `provider status --json` 增加 `keySource`、`keyEnvName`、`keyHint`、`toolPolicy`、`indexedToolCount`、`docsUrl`、`description`，原有字段不变。
  - `describe --json`、`import <client> --json`（`--only`、`--mark-free`；重新导入保留 `toolPolicy`）、`init --json`（`--mock-only`）、`logs summary --json`（`--window`，原 `logs` 变成默认子命令 `logs list`，用法不变）、`search --billing`、`--include-disabled`。
  - `config export`：输出 `config.json`（里面只有 Key 的引用），所有字符串再过一遍脱敏；`--out` 写 0600 文件且不覆盖已有文件。`config import <file>|--stdin [--dry-run]`：先校验（版本、ID、重复、字段类型、含 `***` 的脱敏值）全部列出，有变化才写，写前备份到 `backups/`（保留最近 10 份），`secrets.json` 不动，返回 `{changed, dryRun, backup, providersCount, missingKeys}`。导出没有走 `redact()`，因为它会把 `auth` 引用整个换成 `***`，导出的文件就导不回去了。
- Rust 桥接（`apps/desktop/src-tauri/src/bridge.rs`）：
  - 白名单增加 `provider add|set|remove|tools`、`init`、`import claude|codex|pi`、`describe`、`config export|import`。
  - `every_free_api` 拒绝 `--key-stdin`、`--secrets-stdin`、`--stdin`（子进程 stdin 为空）、会把密钥放进 argv 的 `--env`、`--header`，以及写到数据目录外的 `--out`。
  - 新命令 `every_free_api_stdin(args, stdin)`：只放行 `provider add`、`provider set`、`config import`，且必须正好带一个 stdin 参数；用管道写入后关闭，日志只记命令词和耗时，报错不回显参数。
  - 新命令 `open_data_dir`：用 opener 插件在访达里打开数据目录（不存在就先建），返回路径。

## 人用体验改造第二阶段（2026-12-10）

按设计 0001 第 8 节第二阶段，桌面端接上第一阶段的写接口。新组件只用 shadcn CLI 加了 checkbox、collapsible、popover（`apps/desktop/CREDITS.md` 已更新），组件内部没改。

- 供应商页（`pages/providers.tsx`）：
  - 顶部「快速开始 · 3 步」卡片（`components/onboarding-card.tsx`）：添加供应商（Mock 不算）、装到 AI 客户端、花费保护（显示策略和已授权的付费上限）。可「暂不提示」（存 localStorage），前两步完成后自动收起。
  - 空状态：快速开始按钮 Treg、Monid、o11、ToolRouter，「添加供应商」「从 Claude Code / Codex / Pi 导入 MCP」，次要按钮「添加 Mock 体验数据（离线、免费）」。首次启动不自动加 Mock，CLI `init` 不变。
  - 添加/编辑对话框（`components/provider-dialog.tsx`）：预设快选、Key 输入默认遮住、眼睛按钮只显示正在输入的 Key、「去 XX 获取 Key」外链、允许付费开关和单次上限（快捷 $0.01/0.05/0.1/0.5）、自定义 MCP（命令或 URL、环境变量/请求头）。Key 只经 `every_free_api_stdin`（`--key-stdin`/`--secrets-stdin`）传给 CLI；已存的 Key 只显示尾号。保存后能测试的会自动测一次。
  - 表格：行内启用 `Switch`、Key 尾号、付费额度、余额（单独一列，手动查询，带时间）、连接状态（按 `TestResult.status` 分 正常 / 未验证 Key / Key 无效 / 连不上）、测试连接、编辑 / 官网 / 删除（`AlertDialog` 确认）。四个统计卡可点击筛选。CLI 错误里带终端命令的提示（如缺 Key）换成界面操作（「填写 Key」）。
  - 导入的 MCP 计费为默认时显示「计费未知·点此设置」（MCP 没有价格，`default` 等于未知）。
- 导入已有 MCP（`components/import-mcp-dialog.tsx`，供应商页、引导卡、客户端页共用）：先 `--dry-run` 预览，勾选后导入，可选「标记为免费」。
- 客户端页（`pages/clients.tsx`）：路径缩短（`~` 开头、中间省略，悬停看全路径）、复制配置文件路径和检查命令、「导入已有 MCP（n）」、安装后没有可用供应商时提示去供应商页。
- 设置页「核心连接」卡片加「在访达中打开数据目录」（`open_data_dir`），只在 App 里显示。完整的设置页调整留给第三阶段。
- 截图：`docs/screenshots/` 重拍（供应商页换成新表格）；第一次使用流程 `docs/design/assets/phase2-01-empty.png` 到 `phase2-06-providers.png`。
- `apps/desktop/scripts/screenshots.py --walkthrough <临时目录> <输出目录>`：在空数据目录里用无头 Chrome 点完整流程（选 Monid 预设、填假 Key、开单次上限 $0.05、保存并测试、导入 Claude Code 里的 2 个 MCP、一键安装到临时 Claude Code），之后检查假 Key 没有出现在任何 IPC 返回和页面里（23 次 IPC，0 次泄露）。

## 人用体验改造第三阶段（2026-12-10）

按设计 0001 第 8 节第三阶段，工具页改成按工具开关、试运行和在比价表里直接修复。没有加新的 shadcn 组件。

- 后端：
  - `router.call` 新增 `freeOnly`：实际计费不是免费的工具一律拦下（`code: "not_free"`，记一条 blocked 日志），在付费策略之后检查，所以付费且未授权的仍报 `paid_not_authorized`。所有被拦的调用都带 `code`（`disabled_by_user`、`paid_not_authorized`、`billing_unknown` 等），MCP `call_tool` 放在 `meta.code`。
  - CLI `call <provider>/<tool> --free-only --args <JSON 对象> --json`，输出 `{ok, blocked, code, requestId, content, error, costUsd}`，被拦也退出 0；`--free-only` 不能用于能力 ID。
  - Rust 桥接只放行 `call <provider>/<tool> --free-only [--args <json>]` 这一种 `call`，其他 `call` 仍拒绝。
  - SQLite 加 `busy_timeout` 和 `BEGIN IMMEDIATE`：桌面 App 同时起多个 CLI 进程时会报 “database is locked”（截图流程里偶发，`tests/integration/concurrent-cli.test.ts` 24 个并行进程改前 3/3 失败，改后通过）。
- 工具页（`pages/tools.tsx`），三个标签：
  - 工具浏览与开关：默认列出本地已索引工具，搜索时带 `--include-disabled`。供应商筛选、「只看免费」「显示已关闭」、英文关键词提示和示例按钮（reddit、weather、scrape、youtube）。每行一个 `Switch`，写 `--disable-tool=<名称>`/`--enable-tool=<名称>`，提示里可撤销。Treg、Monid 这类远程目录在页脚说明只列出搜过的工具。
  - 工具详情抽屉（`components/tool-details-sheet.tsx`）：计费、单价和来源、开关、参数表（字段名、类型、必填、说明）、原始参数定义。试运行只对已启用的免费工具开放，付费、计费未知、已关闭、不可用的按钮置灰并写明原因；后端再用 `--free-only` 兜底。
  - 能力比价：状态和说明全部中文，按 `status` 和价格生成，不显示 CLI 的英文原因。行尾按钮：缺 Key →「去填 Key」，未开付费 →「开启付费授权」（没有单价的不给按钮，开了也不会调用），超上限/超预算 →「调整上限」。对话框（`components/route-fix-dialog.tsx`）只改这一项，Key 经 `every_free_api_stdin` 传入，保存后原地重新比价并高亮该供应商。能力下拉框加宽，不再截断。
  - 已禁用（N）：按供应商列出关掉的工具，可单个恢复、整个供应商恢复，白名单模式可恢复为全部启用。
- 截图：`docs/design/assets/phase3-01-browse.png` 到 `phase3-09-disabled.png`（`screenshots.py --phase3 <空目录> <输出目录>`：Mock + Treg + Monid 不填 Key，关掉 echo、抽屉里试运行天气工具、付费工具按钮置灰、Reddit 搜索比价两行缺 Key、在 Treg 行填假 Key 后同一页变成「未开付费」、再开 $0.01 上限变成「可调用」、已禁用页全部恢复；25 次 IPC 0 次泄露，试运行 1 次，花费 0）。`docs/screenshots/` 重拍。
- 测试基础：集成测试原来各自在 `beforeAll` 跑 `tsc`，负载高时一个文件重写 `dist` 会撞上另一个文件正在跑 CLI（`cli-json` 偶发拿到空的供应商列表），改成 vitest `globalSetup` 只构建一次。

## 人用体验改造第四阶段（2026-12-10，四个阶段全部完成）

按设计 0001 第 8 节第四阶段：花费洞察、路由顺序和配置迁移。没有加新的 shadcn 组件。到这一阶段为止，设计 0001 的四个阶段都已完成；还没做的都需要真实 Key 或 Ezra 在原生窗口里操作，列在本节末尾。

- 后端：
  - 日志表加 `code` 列（启动时迁移），被拦下的调用记下原因代码（`disabled_by_user`、`paid_not_authorized`、`not_free`、`needs_key`、`unavailable` 等），`logs --json` 返回 `code`。界面按代码显示中文原因，不显示英文 `reason`。
  - `config import --json` 增加 `diff`（新增、删除、修改的供应商，路由和预算是否变化），`--dry-run` 也返回，界面先预览再导入。
- 桌面端 API 和 Rust 桥接：`setStrategy` 支持 `providerOrder`（`strategy --order=<ids>`，空值清除）和 `maxAttempts`；`clearBudget`（`budget set --clear`）；`logsSummary`；`configImport` 只经 `every_free_api_stdin`。新 Tauri 命令 `save_config_export`：运行 `config export`，写到 `~/Downloads/every-free-api-config-<时间>.json`，0600，不覆盖已有文件，文件名必须符合这个格式。
- 设置页（`pages/settings.tsx`）：
  - 路由：四种策略单选，当前策略带「当前」标记；供应商顺序可上下移动，手动顺序时高亮并注明「手动顺序按这里依次尝试」，未保存进顺序的新供应商标「保存后加入」；「恢复为添加顺序」；一次调用最多尝试 1–10 个供应商（说明有副作用的工具只试 1 次）。只保存改动的项。
  - 预算卡片加「清空所有上限」（确认后执行）。
  - 导入与导出配置：导出到「下载」，提示文件里没有 Key；从文件导入先显示变化（新增、删除、修改的供应商，路由、预算变化，缺 Key 的供应商），确认后导入并提示备份路径；内容完全相同时只提示，不弹窗。CLI 报错翻译成中文。
  - 开发者与诊断信息默认收起（`Collapsible`，展开/收起），里面是 CLI 路径、数据目录和「在访达中打开数据目录」。
- 日志与花费页（`pages/logs.tsx`）：三张卡片（本周期花费和预算进度、调用次数和免费占比、各供应商花费），本月每日调用次数/花费图表（带图例，可切换），按结果、供应商、关键词筛选，点一行打开详情抽屉（中文原因、请求 ID、重试次数，以及对应的修复入口，如「去开启该供应商付费授权」「去填该供应商的 Key」）。抽屉不显示调用参数。被拦下或失败的调用花费显示 $0，只有成功但没有价格的才显示「未知」。
- 截图：`docs/design/assets/phase4-01-settings-order.png` 到 `phase4-09-logs-sheet-blocked.png`（`screenshots.py --phase4 <空目录> <输出目录>`：Mock 演示数据加 Treg 假 Key，补几天演示日志；在界面里选手动顺序、把 Mock (paid allowed) 移到最前、最多尝试 5 个并保存，`route demo.lookup` 随之选中 mock-paid；导出到临时 HOME 的 Downloads，文件里没有假 Key；改一份配置导入，预览显示删除 mock-paid 和预算变化，导入后生成备份；清空上限确认框；诊断信息；日志卡片、花费图、筛选、被拦调用的详情抽屉。17 次 IPC，0 次泄露）。`docs/screenshots/` 重拍。
- 中英文 README 的桌面应用一节改写：界面里可以添加供应商、填写 Key、开关工具、排列供应商顺序、导入导出配置，不需要终端。

四个阶段都完成后仍未做的（原因）：
- 原生 App 窗口里手动点击第二到第四阶段的界面（包括「在访达中打开数据目录」和导出到真实「下载」文件夹）：按规定不把 App 切到前台，后台窗口截图是白屏；界面只在无头 Chrome 加真实 CLI 和组件测试里走过，需要 Ezra 亲自点一遍。
- Treg、Monid、o11、ToolRouter 的真实 Key 验证、余额和付费调用：没有 Key，按规定不读本机密钥、不注册、不付款。日志页的花费数据只用 Mock 验证过。

## 桌面界面简化（2026-12-11）

目标用户是装了 Codex、想接一个 API 的普通人。参照 CC Switch，把首页、添加页、设置和工具页里用不上的东西收起来，同时让「可以同时开好几家」一眼看得出。`src/lib/api.ts` 只新增了 `setBilling`（`provider set <id> --billing <free|paid|unknown>`），原有函数和 CLI 契约没变，Rust 桥接和根目录源码没有改。

- 顶栏（`App.tsx`、新文件 `components/client-capsules.tsx`）：
  - 中间是「接入」加 Claude Code、Codex、Pi 三个独立胶囊。每个胶囊各自表示一个接入状态，可以同时接入几个，不是切换用的分段标签。
    - 已接入：绿色带勾。
    - 检测到但没接入：虚线框带蓝色加号，点一下直接接入（照常先备份，不弹确认框）。接入后弹出提示「已接入 Codex，重启 Codex 后…」。
    - 没检测到：灰色，写「未检测到」。
    - 读取出错：琥珀色。
  - 已接入的胶囊点开是弹出框：配置文件路径（缩短，可复制）、重启提示，以及「导入已有 MCP」「恢复备份」「卸载」三个操作。恢复备份和导入复用客户端页的对话框，改成受控模式。
  - 右上角只剩「工具」「记录」两个入口，去掉了搜索图标和客户端图标。`#clients` 页和 ⌘K 里的入口还在。
  - 去掉了引导卡片（`onboarding-card.tsx` 已删除）。空状态保留 5 张平台卡片和导入链接，说明改成「可以同时添加多家，一起开着用」。
- 添加页（`components/provider-editor.tsx`）：
  - 药丸只有 Treg、Monid、o11、ToolRouter、其他。o11 官方 MCP、ToolRouter 官方 MCP、Mock 收进「更多预设 / 测试」下拉。
  - 平台只露出 API Key。名称、备注、官网、付费授权和 ID 都放进折叠的「更多设置（可选）」，折叠时在按钮旁显示已设的项。打开付费开关时，单次上限自动填 $0.05。
  - 「其他」只露出地址、API Key 和计费方式。计费只有「免费 / 自带额度」和「付费工具（需设置上限）」两项，默认免费，不再给「未知」。连接方式、请求头和环境变量放在「更多设置」里。
- 首页卡片（`pages/providers.tsx`，判断逻辑在 `lib/provider-checks.ts`，与核心 `decide()` 的顺序一致）：
  - 标签带直接修复入口：
    - 「缺 Key，去填写」：进编辑页。
    - 「需确认计费才能调用」：计费未知，菜单里可标为免费。
    - 「未开付费，点此开启」：一键开启 $0.05 上限。
    - 「付费但无单价，不会调用」：自定义 MCP 标成付费，没有单价。
  - 只有真的能被调用时才显示绿色「已启用」。
  - 启用开关一直显示，不再只在悬停时出现，提示里写明「不影响其他供应商」。
  - 列表上方一行汇总：
    - 开了多家时：「已同时开启 N 家 · Codex 共享，自动免费优先」；
    - 只开一家时：「已开启 1 家 · 可同时添加并开启多家，自动免费优先调度」。
  - 列表下方加收尾提示：已接入客户端时写「已接入 Codex，重启 Codex 后直接让它搜工具或调用 API 即可。」，没接入时引导点顶栏胶囊。
- 设置页（`pages/settings.tsx`）：
  - 去掉供应商顺序列表，改成一行说明：在首页拖动卡片调整顺序。
  - 「一次调用最多尝试」和诊断信息合进默认收起的「高级设置」卡片。
- 工具页（`pages/tools.tsx`）：默认是「全部工具」和「已关闭（N）」两个标签，比价挪到右侧的「同一件事谁家便宜」，比价里的字段和说明改成更直白的说法。
- 发现：核心 `decide()` 会拦下所有「付费但价格未知」的调用，所以自定义 MCP 标成付费后永远不会被调用，开付费授权也没用。界面上用「付费但无单价，不会调用」标签和计费说明提示这一点，没有改核心。是否让自定义 MCP 手填单价，需要 Ezra 决定。
- 截图（`screenshots.py --simple <空目录> <输出目录>`，浅色和深色各一套，共 16 张，在 `docs/design/assets/`）：
  - `simple-01-empty-capsules`：空状态，Codex 胶囊待接入；
  - `simple-02-add-treg`：Treg 添加页；
  - `simple-03-add-other`：其他添加页；
  - `simple-04-cards-badges`：同时开 4 家，带标签、汇总行和收尾提示；
  - `simple-05-client-popover`：Codex 弹出框；
  - `simple-06-settings` 和 `simple-06b-settings-bottom`：简化后的设置页，以及收起的高级设置；
  - `simple-07-tools`：工具页。

  脚本在界面里点 Codex 胶囊完成接入，再用 CLI 加 Monid（假 Key）、o11（不填 Key）和一个计费未知的旧 MCP。62 次 IPC 回复和 62 组 CLI 参数里都没有出现假 Key。`--walkthrough`、`--phase3`、`--phase4`、`--ccstyle`、`--custom` 已改成适配新界面并重新跑通，输出写到临时目录，旧截图没有覆盖。`docs/screenshots/` 已重拍。
- 测试：桌面端 Vitest 88 项（胶囊、弹出框、标签修复、汇总行、一直显示的开关、5 个药丸和更多预设、其他的计费默认值、设置和工具页的新结构），`tsc -b`、`vite build` 通过。根目录源码没改，没有重跑根目录测试。

## 桌面界面改成 CC Switch 样式（2026-12-10）

Ezra 不要侧栏、表格和统计卡，要“像 CC Switch 一样，直接就是填 API 的地方，要有加号”。布局参照 CC Switch（MIT，Copyright (c) 2025 Jason Young），移植过来的文件开头注明出处，`apps/desktop/CREDITS.md` 有对照表和 MIT 原文。基础组件仍是 shadcn。

- 外框（`App.tsx`）：去掉侧栏。左上角蓝色大字「Every Free API」和齿轮（设置）；右上角搜索（⌘K）、工具与能力、客户端、日志与花费三个图标（中文提示），最右橙色圆形「+」。默认是供应商列表，子页面左上角有返回箭头，标题由外框显示（`InShellContext` 让 `Page` 不再重复标题）。原来的 `#tools`、`#clients`、`#logs`、`#settings` 链接不变。
- 供应商列表（`pages/providers.tsx`）：每个供应商一张大卡片，拖动把手、图标、名称、蓝色官网链接、备注；标签 已启用 / 已关闭 / 缺 Key（点了直接去填）/ 付费 ≤ $x/次 / 计费未知 / 测试结果。右侧余额（已用取本月日志，剩余查余额接口，刷新按钮和「刚刚」之类的时间；不支持余额的不显示；读取失败显示「读取失败」，原因在悬停提示里，后台查询不弹提示）。悬停出现启用开关、编辑、测试、更多（复制、删除确认）。拖动排序（dnd-kit）保存为路由的供应商顺序；手动顺序策略下只重排已保存的那些。点卡片进编辑页。
- 添加/编辑页（`components/provider-editor.tsx`，替换原 `provider-dialog.tsx`）：整页，返回箭头、「预设供应商」药丸（Treg、Monid、o11、ToolRouter……Mock 放最后，另有导入已有 MCP）、提示「只需填写 API Key，请求地址已预设」、大图标、名称、备注、官网链接、API Key（眼睛按钮、「获取 API Key」链接）、付费上限（默认关）、右下角 取消 和「+ 添加」。编辑页用同一个表单，已保存的 Key 只在占位符里显示尾号。
- 空状态：Treg、Monid、o11、ToolRouter 四张大卡片和「添加其他」，以及导入已有 MCP。首次启动仍不自动加 Mock。
- 图标：Treg、Monid、o11、ToolRouter 官方图标放在 `src/assets/providers/`（来源见 CREDITS.md），其他供应商显示首字母。
- 获取 Key 链接：Monid、o11、ToolRouter 指向各自创建 Key 的页面；Treg 没有找到单独的 Key 页面，链接到首页 `https://treg.to`。
- CLI：`provider add|set` 新增 `--notes`、`--website`，存进配置；没填官网时界面用预设的官网。
- 顺带修的存储竞争（`src/core/storage.ts`）：全新数据目录里列表页同时发出的几条 CLI 命令会报 `database is locked` 或 `duplicate column name`。现在切 WAL 遇忙重试，建表和补列放进 `BEGIN IMMEDIATE` 事务。`tests/integration/concurrent-cli.test.ts` 新增“全新目录并发首读”（5 轮，每轮 9 个进程），修前约三分之一失败，修后连续 6 次通过。
- 客户端页恢复备份对话框：路径太长时撑出对话框，改成换行。
- 截图：`docs/design/assets/ccstyle-01-list.png`（4 个供应商）、`ccstyle-02-empty.png`、`ccstyle-03-add-treg.png`、`ccstyle-04-edit-masked-key.png`、`ccstyle-05-hover-actions.png`，以及左边 CC Switch `main-zh.png`、右边我们同尺寸窗口的 `ccstyle-compare.png`。`screenshots.py --ccstyle <空目录> <输出目录>`：在界面里从空状态选 Treg、填假 Key、添加，CLI 补 Monid（备注）、o11、Mock（关闭），检查编辑页只显示尾号；20 次 IPC，0 次泄露。列表里余额显示「读取失败」，因为都是假 Key。`docs/screenshots/` 全部重拍；`--walkthrough`、`--phase3`、`--phase4` 已改成适配新界面并重新跑通（34、28、17 次 IPC，都是 0 次泄露），这三组旧截图没有覆盖。

## 「其他供应商」简单表单（2026-12-10，第 69 项）

添加别的平台不好找，也不好填，现在改成填地址和 Key 就行。

- 入口：空状态的「添加其他」卡片（副标题「填地址和 Key」）和右上角橙色「+」都打开添加页，默认选中自定义预设。预设药丸还在，平台卡片仍打开各自的预设。自定义预设改名「其他供应商」，说明「任何支持 MCP 的工具平台：填地址和 API Key。」（`labels.ts`）。
- 表单（`components/provider-editor.tsx`）：默认 HTTP。字段依次为名称（选填，默认取地址里的域名）、地址（占位 `https://example.com/mcp`）、API Key（选填，密码框带眼睛按钮）、计费方式（免费 / 付费 / 未知）、官网链接、备注。Key 以 `Authorization: Bearer <Key>` 存进 `secrets.json`，不写 `config.json`。Key 旁的「高级」可改请求头名称，改了以后直接发原始 Key，不加 Bearer。ID、连接方式（HTTP / SSE / 本地命令）、环境变量和请求头键值对放在折叠的「高级设置」里。stdio 和 HTTP 切换时清空键值对，环境变量不会变成请求头。名称没有英文字母时（例如中文名），ID 用地址的域名。
- 编辑：Key 框留空就保留已保存的 Key，占位符显示「已保存（••••尾号）」；值太短没有尾号时只显示「已保存」，不显示值。可以清除已保存的 Key。改 Key 的请求头名称需要重新填 Key，因为已保存的值读不回来。
- CLI（原来的密钥写法做不到，所以改了核心和 CLI，并补了测试）：
  - `provider status --json` 新增 `upstreamHints: {env:[{name,hint}], headers:[{name,hint}]} | null`，只给名称和尾号，并去掉开头的 `Bearer `。用列表而不是对象，因为 `redact()` 会把 `Authorization` 这类键下的值整个换成 `***`。
  - `provider set --secrets-stdin --secrets-merge`：只改给出的名称，值为 `null` 表示删除，其余保持不变；全部删光时清掉引用。不带 `--secrets-stdin` 会报错。桌面编辑页总是用合并方式，添加页写完整的一份。
  - Rust 桥接不用改，`--secrets-merge` 不在禁止列表；`bridge.rs` 加了一条测试断言。
- 测试：根目录新增 `mergeSecrets` 单元测试，`cli-json.test.ts` 新增集成测试（尾号列表、`config.json` 不含 Key、`secrets.json` 为 0600、合并编辑、删光变 null、两种报错）。桌面 `pages.test.tsx` 新增「其他供应商」8 个测试，更新「+」、空状态、药丸名称；`api.test.ts` 新增 `--secrets-merge` 参数测试。
- 截图：`screenshots.py --custom <空目录> <输出目录>` 生成 `docs/design/assets/custom-01-empty.png`、`custom-02-add-from-plus.png`、`custom-03-filled.png`（地址和隐藏的假 Key）、`custom-04-advanced.png`、`custom-05-edit-masked.png`（「已保存（••••7f2a）」）。脚本在界面里走完整个添加流程，然后在磁盘上检查：`config.json` 不含 Key，`secrets.json` 是 0600 且有 `Authorization: Bearer`。10 次 IPC 回复和 10 组 CLI 参数里都没有假 Key。地址用的是 `127.0.0.1:9`（关闭的端口），连接测试显示「连不上」，截图前隐藏了提示框。
- 真实 CLI（临时 HOME，假 Key）：按 App 的参数添加 HTTP 供应商，`config.json` 里 0 处 Key，`secrets.json` 为 600，`provider status` 只显示 `••••9b1e`；合并加 `X-Team` 后两个请求头都在；两个都设为 null 后 `upstreamHints` 为 null，`secrets.json` 里不再有 Key。
- App：重建 sidecar 和 arm64 `Every Free API.app`（`target/release/bundle/macos/`，19:15）。打包进去的 sidecar 支持 `--secrets-merge`，`target/aarch64-apple-darwin/` 下没有 `.app`。
- 没做：没有新增 shadcn / Magic UI 组件，所以 `CREDITS.md` 不用改。引导卡片（OnboardingCard）是「选一个平台」的步骤，没有改。没有对真实的第三方 MCP 服务测试过。

## 已完成

- CC Switch 发展史调研见 [docs/research/cc-switch-history.md](docs/research/cc-switch-history.md)，技术栈决策见 [ADR 0001](docs/adr/0001-tech-stack.md)。
- 技术栈用 TypeScript 和 Node 22.13 以上，配官方 MCP SDK、`node:sqlite`（FTS5）、Ajv、commander、Vitest。图形界面见下面“桌面界面”。
- 核心部分（`src/core`）包括能力数据模型、Adapter 接口和来源标签（official-live、local-estimate、manual、unknown），还有默认拒绝的付费策略、FTS5 工具索引、路由、带脱敏的调用日志，以及原子写入的配置和密钥存储。
- 适配器（`src/adapters`）：
  - Mock。
  - Treg：从公开目录搜索并描述工具，带 token 调用，按单次上限透传 `X-Treg-Route-Max-Cost`，读取 `X-Treg-Cost-Micro`。
  - 通用上游 MCP，支持 stdio、HTTP、SSE。
  - Monid（`monid`）：免费公开目录搜索和详情；有密钥时用 `/v1/inspect` 取参数定义，`/v1/run` 调用并轮询，单次上限作为 `maxCost` 传入（未授权传 0），从 `billing.reportedCost` 读取费用，`/v1/wallet/balance` 查余额。官方 MCP 只支持 OAuth，暂不接入。
  - o11（`o11`）：无密钥时用公开工具参考（8078 个工具）在本地排序搜索，价格标为 local-estimate；有密钥时用 `find_tools`、`inspect` 取实时价格，`call` 传 `maxCostMicros`，用 `get_invocation` 等待结果，读取 `billedMicros`，`balance` 查余额。
  - ToolRouter（`toolrouter`）：公开目录搜索和描述，每个技能是一个工具（`<tool>/<skill>`）。免费技能可调用；付费技能官方不给单价也没有调用上限参数，价格标为 unknown，策略会阻止。支持异步任务轮询和余额查询。
  - 官方 MCP 封装（`o11-mcp`、`toolrouter-mcp`）：复用通用上游 MCP，加上工具白名单、按工具的计费规则（manual）和 REST 余额。账户、密钥、充值、团队类工具被隐藏，直接调用也会拒绝。
  - 公共 HTTP 工具放在 `src/adapters/common.ts`，Treg 已改用。
  - 每个预设都有接口地址、认证方式、获取密钥的网址。
- 四个平台的对比调研见 [docs/research/provider-comparison.md](docs/research/provider-comparison.md)，每项附来源和调查日期。
- 统一 MCP 入口（`src/gateway`）通过 stdio 提供 `search_tools`、`describe_tool`、`call_tool`、`list_providers` 四个工具。
- Claude Code 集成（`src/clients`）：
  - 一键安装和卸载到 `~/.claude.json` 用户级配置，写入前备份、原子写入，保留其他字段和 600 权限，支持 `CLAUDE_CONFIG_DIR`。
  - 首次运行时导入已有的 MCP 服务器，环境变量和请求头存入 secrets.json。
- Codex 和 Pi 集成（[ADR 0003](docs/adr/0003-codex-and-pi-clients.md)）：
  - `install|uninstall|import|restore codex|pi`。Codex 写 `~/.codex/config.toml` 的 `[mcp_servers.every-free-api]`（支持 `CODEX_HOME`），Pi 写 `~/.pi/agent/mcp.json` 的 `mcpServers`（支持 `PI_CODING_AGENT_DIR`）。
  - 自己改文件，不调用 `codex mcp add` 和 `pi mcp add`（Ezra 2026-12-09 确认）：官方命令不备份，Codex 重装会丢掉用户加的键并改文件权限，Pi 不是原子写入。
  - TOML 用 `@decimalturn/toml-patch` 3.3.5（MIT，锁定版本）：首次安装把独立的表追加到末尾，前面内容逐字节不变；更新只改有差异的键，保留注释和用户加的键（如 `tool_timeout_sec`）；写前再解析比对，不一致就拒绝写入。卸载后文本与安装前一致。
  - 写入前备份到 `~/.every-free-api/backups/`（`codex-config.toml.*.bak`、`pi-mcp.json.*.bak`，各保留 10 份），原子写入，保留原文件权限；内容没变不写；配置目录不存在时报错；文件解析失败时不改动，也不打印内容。
  - 新增 `restore <客户端>`（Claude Code 也可用）：默认恢复最新备份，`--list` 列出，`--from` 指定；恢复前先备份当前文件。
  - 导入读取用户级和 `--project` 项目级配置，计费为 unknown，标记免费前调用被阻止。复现不了的条目跳过并说明原因（Codex `bearer_token_env_var`、`env_http_headers`、`http_headers_helper`；Pi OAuth 和 `${NAME}`、`!命令` 展开）。`enabled = false` 导入后为停用。stdio 的 `cwd` 现在会传给上游。
  - 实测 Codex 不把父进程的环境变量全部传给 MCP 服务器，所以安装条目在用户设置了 `EVERY_FREE_API_HOME` 时会把它写进 `env`（三个客户端都这样做）。
  - 安装条目的 Node 路径（三个客户端，`src/clients/node-path.ts`，Ezra 2026-12-09 确认）：Homebrew 的 Node 写 `<前缀>/bin/node`（本机 `/opt/homebrew/bin/node`），不行再用 `<前缀>/opt/<formula>/bin/node`，不写带版本号的 Cellar 路径，`brew upgrade` 后不用重装；其他安装方式保持 `process.execPath`；`install <客户端> --node <路径>` 可以手动指定，路径不存在时报错。没有选 `npm link` 的 `every-free-api` 命令，因为它靠客户端的 PATH 找 `node`，从程序坞启动的图形客户端通常找不到。
  - 共享类型放在 `src/clients/common.ts`，客户端注册表在 `src/clients/index.ts`，CLI 按客户端分派。
- 标准能力和比价路由（[ADR 0002](docs/adr/0002-capabilities-and-routing.md)）：
  - 能力数据放在 `registry/`：`web.search`、`web.scrape`、`reddit.search`、`youtube.get_transcript`，各有输入输出 Schema、参数映射、输出映射和 `sideEffect`、`safeRetry`、`cacheable` 标记。用户可在 `~/.every-free-api/registry/` 放同 ID 文件覆盖。
  - 只收录调用同一上游、参数一致、且至少两家平台都提供的实现，每个绑定写明核验级别（contract+example、contract、docs-summary）和证据。被排除的 22 个工具及原因见 `registry/excluded.json`，其中 2 个是只有 Treg 收录的 crawl4ai（`web.search`、`web.scrape`），标 `rule: single-platform`。注册表 Schema 要求每个实现至少两家平台；路由里单平台实现标 `single_platform`，只比价不调用；没有合格实现的能力保留定义，标为不可路由（`routable: false`），调用直接拒绝。目前四个能力都可路由。
  - 四种确定性策略：Free Only、Free First（默认）、Lowest Cost、Manual。Free First 没有可用的免费工具时，付费工具按价格从低到高回退，与 Lowest Cost 相同；同价时看供应商偏好顺序，再看价格来源和工具 ID。价格来源标为 official-live、local-estimate、manual 或 unknown；价格未知的工具不会被自动选中付费调用；没有密钥的供应商在比价中显示“需要 Key”，从不调用。
  - 预算：全局单次上限和总额上限（按日、月或全部），超出时在调用前阻止；单次上限取全局和供应商上限中较小的值并传给平台。
  - 幂等：每次调用有请求 ID（可自带），同一 ID 已成功时直接返回上次结果，不再发送；进行中或状态未知时拒绝重发；失败后可用同一 ID 重试。每次尝试把 `as-<请求ID>-<序号>` 作为幂等键发给 Treg（`Idempotency-Key`）、o11（`idempotencyKey`）和 Monid（`idempotency-key`）。
  - 故障转移：只读能力按顺序换供应商并写日志；有副作用的能力或执行状态未知的调用不自动换。
  - MCP：`search_tools` 返回 `capabilities` 比价，`describe_tool` 接受能力 ID，`call_tool` 支持 `capability`、`strategy`、`providers`、`request_id` 并返回选中的供应商和原因。原生调用不变。
  - 顺带修复：o11 公开工具参考的入参解析；`requires_adapter` 的 o11 工具标为不可用。
- 命令行包括 `init`、`provider presets|add|list|status|set|tools|test|balance|remove`、`import|install|uninstall|restore claude|codex|pi`、`index`、`search`、`describe`、`call`（工具或能力）、`capabilities`、`compare`、`route`、`strategy`、`budget show|set`、`logs list|summary`、`config export|import`、`serve`。
- 已写好中英文 README 和 Apache-2.0 许可证。
- 桌面界面（`apps/desktop`，[ADR 0004](docs/adr/0004-desktop-app.md)，组件清单 [CREDITS.md](apps/desktop/CREDITS.md)）：
  - 模板 create-tauri-ui 1.2.2（MIT），Tauri 2 + React + Vite。组件全部用 shadcn CLI 生成（radix-nova 样式，和 CC Switch 一样基于 Radix），效果用 Magic UI 的 number-ticker、border-beam、blur-fade（MIT），另有 lucide、sonner、cmdk、recharts、TanStack Query。没有手写基础组件。
  - 五个页面：供应商（状态、是否需要 Key、余额、连接测试）、工具与能力（搜索、按能力比价、所选供应商和原因，可切换策略）、客户端（Claude Code、Codex、Pi 安装/卸载带确认，可选一份备份恢复；配置目录不存在时禁用安装）、日志与花费（调用记录、花费、按日图表、预算上限）、设置（默认策略、预算、桥接信息）。另有 ⌘K 命令面板。
  - 连接方式：Rust 桥接（`src-tauri/src/bridge.rs`）运行已构建的 CLI 加 `--json`，参数前缀白名单只放行界面用到的命令。为此给 CLI 补了 `--json` 输出（`provider presets|status|test|balance`、`clients`、`install|uninstall|restore`、`search`、`capabilities`、`route`、`strategy`、`budget`、`logs`），核心代码未改。`clients --json` 用 ClientTarget 注册表，另带 `file`、`configDirExists`、`installed`、`entry`、`backups`、`error`。
  - 打包（ADR 0004 第 4 节）：`npm run app` 生成自带 CLI 和 Node 的 `Every Free API.app`，145 MB（zip 46.7 MB，压缩 `.dmg` 47.7 MB）。CLI 用 esbuild 打成一个文件，再用 Node v26.15.0 官方的单文件可执行程序（SEA，`node --build-sea`）和 Node 合成一个 `every-free-api` 可执行文件（140.3 MB），作为 Tauri sidecar（`externalBin`）放在 `Contents/MacOS/`。能力表作为 SEA 资源打进去，`node:sqlite` 可用。构建脚本 `apps/desktop/scripts/build-sidecar.mjs`：按 `SHASUMS256.txt` 校验下载的 Node。只支持 Apple 芯片（arm64）的 Mac，不做 Intel 版（Ezra 2026-12-09 决定），中英文 README 已写明。
  - 桥接：release 构建用 App 自带的 CLI，`tauri dev` 优先用仓库的 `dist/cli/index.js`，`EVERY_FREE_API_CLI` 可覆盖。设置页显示模式、CLI 路径、客户端使用的副本路径。只记录 CLI 命令词和耗时（不记参数）。
  - 客户端启动命令：自带 CLI 安装客户端时，先把自己复制到 `~/.every-free-api/bin/every-free-api`（`src/clients/standalone.ts`），配置写成 `<副本> serve`，不依赖 Node 也不依赖 App 位置；App 启动时副本已存在就更新。`--node` 在这种模式下报错。
  - 签名：不签名、不公证（Ezra 2026-12-09 决定，同 CC Switch 早期）。Tauri 用 `signingIdentity: "-"` 做完整的 ad-hoc 签名，`Entitlements.plist` 给 V8 需要的 `allow-jit` 和 `allow-unsigned-executable-memory`（hardened runtime 下没有这两项，Node 一启动就崩）。中英文 README 写明第一次打开的两种方法（隐私与安全性 > 仍要打开，或 `xattr -cr`）和原因。
  - 截图：`docs/screenshots/`，Mock 演示数据（`apps/desktop/scripts/demo-home.sh`），无密钥。

## 测试结果

2026-12-10 CC Switch 样式改版后：`npm test` 共 210 项通过，20 项真实测试默认跳过（新增 CLI `--notes`/`--website` 1 项、全新目录并发首读 1 项）。桌面端 Vitest 70 项（外框和顶栏、卡片列表、拖动顺序 `droppedOrder`、悬停操作、空状态、添加/编辑页、Key 只显示尾号、余额读取失败）、`tsc -b`、ESLint 无报错；Rust `cargo test --lib` 7 项。重建 sidecar 和 arm64 `.app`（145 MB），`open -g` 后台启动（只给 `PATH=/usr/bin:/bin`，临时 HOME 和数据目录）：日志显示 `Standalone(.../Contents/MacOS/every-free-api)`、`main webview finished loading`，全新数据目录下列表页并发的 `strategy`、`logs summary`、`provider status`、`clients` 都成功，没有切到前台。界面只在无头 Chrome 加真实 CLI 和组件测试里走过，没有在原生窗口里点。

2026-12-10 第四阶段后：`npm test` 共 208 项通过，20 项真实测试默认跳过（`tests/integration/cli-json.test.ts` 新增 3 项：设置的顺序决定 `route` 的选择顺序；`config export` 不含假 Key；`config import` 自动备份、0600、只留 10 份）。桌面端 Vitest 60 项（设置页 8 项、日志页 4 项、图表和筛选 2 项、`labels` 第四阶段 3 项、`api-commands` 第四阶段 4 项）、`tsc -b`、ESLint 无报错；Rust `cargo test --lib` 7 项（新增 `save_config_export` 的文件名校验、0600 写入和不覆盖）。重建 sidecar 和 arm64 `.app`（145 MB）：自带 CLI 在 `env -i PATH=/usr/bin:/bin` 和临时 HOME 下跑通 `--version`、`init`、`strategy manual --order=mock --max-attempts=2`、`logs summary`；`open -g` 后台启动 App（临时 HOME 和数据目录），日志显示 `Standalone(.../Contents/MacOS/every-free-api)`、`main webview finished loading`，`provider status`、`clients`、`strategy` 都成功，没有切到前台。

2026-12-10 第三阶段后：`npm test` 共 205 项通过，20 项真实测试默认跳过（新增 `tests/integration/tool-switch.test.ts` 2 项：关掉的工具 MCP `search_tools` 搜不到、`call_tool` 返回 `disabled_by_user` 并记日志，`--free-only` 不会调用付费工具；`tests/integration/concurrent-cli.test.ts` 1 项）。连续跑 4 次（其中 1 次与 App 打包同时进行）都通过。桌面端 Vitest 41 项（工具页 9 项、`lib/labels.test.ts` 5 项、`lib/api-commands.test.ts` 4 项）、`tsc -b`、ESLint 无报错；Rust `cargo test --lib` 6 项（桥接白名单加了只放行 `call --free-only`）。重建 sidecar 和 arm64 `.app`。

2026-12-10 第一阶段后：`npm test` 共 202 项通过，20 项真实测试默认跳过（新增 `tests/unit/provider-ops.test.ts` 6 项，`cli-json` 从 5 项增到 11 项，`core`、`routing`、`treg`、各适配器单元测试补了按工具开关、结构化状态和 Treg 余额）。桌面端 Vitest 12 项、`tsc --noEmit`、ESLint 无报错；Rust `cargo test --lib` 6 项（新增 stdin 白名单、报错不回显参数，`runs_real_cli_with_mock` 加了 Key 经 stdin 写入、尾号、导出再导入），重建 sidecar 后 Node 和自带 CLI 两种方式都跑通。

2026-12-10 改名后重跑：`npm test` 共 180 项通过（新增 `tests/integration/rename-migration.test.ts` 11 项），20 项真实测试默认跳过。`npm run test:real` 共 17 项通过，3 项跳过（Treg 付费调用，以及两项需要另设 `EVERY_FREE_API_REAL_CONVERSATION=1` 的真实对话）。桌面端组件测试 12 项（客户端页旧条目提示并入已有用例），Rust `cargo test --lib` 4 项，ESLint 和 `tsc -b` 无报错。下面带 2026-12-09 日期、写着 agent-switch 的两项真实对话记录和隔离属性测试是改名前做的，没有用新名字重跑；其余真实测试已在改名后重跑。

**已通过的真实测试**

- 改名迁移（2026-12-10，`.app` 里的 CLI，`env -i PATH=/usr/bin:/bin`，临时 HOME）：预先放 `~/.agent-switch/config.json` 和 Claude 的旧 `agent-switch` 条目；第一次运行打印复制提示，新目录出现、旧目录不变；`clients` 提示旧条目；`install claude` 换成 `every-free-api` 条目，指向 `~/.every-free-api/bin/every-free-api`，并写了备份；`AGENT_SWITCH_HOME` 打印弃用提示。
- 自带 CLI 的桌面应用（2026-12-09 首测，2026-12-10 改名后重建并重跑，macOS 27.0.1，arm64）：
  - `tests/real/standalone.test.ts` 6 项，环境只有 `PATH=/usr/bin:/bin`（确认找不到 `node`），`HOME`、`EVERY_FREE_API_HOME` 和三个客户端配置目录都是临时目录：`--version`、`init`、读内置能力表；`provider status` 列出 mock；`route web.search` 比价；`call mock/echo`；安装到 Claude Code、Codex、Pi，三处命令都是副本路径加 `serve`；`claude mcp list` Connected；`pi mcp list --json` connected、4 个工具；Codex `app-server` 连上并通过 `call_tool` 调用 `mock/echo`。分别对单独构建的 sidecar 和打好的 `.app` 里的 sidecar 运行，全部通过。真实客户端配置的修改时间前后不变。
  - 挪走 App（2026-12-09，改名前）：从复制的 `.app` 安装 Pi 后删除整个 `.app`，`pi mcp list` 仍显示 connected、4 个工具。
  - 启动 App 本身（`open`，只给 `PATH=/usr/bin:/bin`，临时 HOME）：日志显示用的是 `Contents/MacOS/every-free-api`，界面加载后 `provider status`、`capabilities`、`route` 都成功；临时目录里预先放的旧副本被更新（2026-12-09）。2026-12-10 用改名后的 `Every Free API.app` 重做（`open -g`，后台打开）：日志在临时 HOME 的 `Library/Logs/dev.everyfreeapi.desktop/`，显示 `Standalone(.../Contents/MacOS/every-free-api)`、`main webview finished loading`、`provider status ok`。
  - 隔离属性（2026-12-09，改名前，弹窗里还是旧名）：zip 加上 Safari 下载的 `com.apple.quarantine`，用归档实用工具解压。`spctl` 判定 rejected；`open` 后系统弹出“未打开‘Agent Switch’。Apple 无法验证……”，按钮只有“完成”和“移到废纸篓”，App 在 App Translocation 路径下被挂起，对话框关闭后 syspolicyd 记录 “Terminating process due to Gatekeeper rejection”。执行 `xattr -cr` 后签名仍有效，再 `open` 不弹窗，App 正常启动并调用 CLI。

- Codex 0.174.0 和 Pi 1.8.0（`tests/real/clients.test.ts`，2026-12-09，临时 `CODEX_HOME`、`PI_CODING_AGENT_DIR`、`EVERY_FREE_API_HOME`，不调用模型，无需登录，花费为 0）：
  - `every-free-api install codex` 后 `codex mcp list --json` 显示 every-free-api 已启用，stdio 命令正确。
  - Codex app-server（`mcpServerStatus/list`）启动并连上 every-free-api，列出 4 个工具；`mcpServer/tool/call` 调用 `call_tool` → `mock/echo`，返回 `hello from codex`。这是 Codex 直接调用工具，没有经过模型。
  - `every-free-api install pi` 后 `pi mcp list --json` 显示 `connected`，4 个工具。
  - 官方 `codex mcp add/remove other` 和 `pi mcp add/remove other` 改动文件后，我们的条目仍在；`uninstall pi` 后 Pi 不再列出它。
  - 测试前后对真实 `~/.codex/config.toml` 和 `~/.pi/agent/mcp.json` 只取修改时间和大小（不读内容），确认没有变化。

- Codex 和 Pi 真实对话调用 Mock 工具（2026-12-09，Ezra 授权，用本机已登录的账号和默认模型，各一次简短对话）：
  - 不改任何配置文件。Codex 用 `codex exec --ephemeral -s read-only` 加临时 `-c mcp_servers.agent-switch.command/args/env/default_tools_approval_mode="approve"` 参数挂载 Agent Switch。Pi 在临时工作目录写项目级 `.pi/mcp.json`（`exposure: "direct"`），用 `pi -p --no-session --approve` 只对这一次运行信任项目配置。Agent Switch 用临时 `AGENT_SWITCH_HOME`（`init --no-import`）。
  - 提示词要求模型调用一次 `call_tool`，参数为 `tool_id: "mock/echo"`。两个模型都只调用了一次，返回原文：Codex 得到 `hello from codex conversation`，Pi 得到 `hello from pi conversation`，Agent Switch 记录的费用都是 $0。
  - Codex（ChatGPT 登录，配置里的默认模型 `gpt-6.2-astra`）：输入 53,516 tokens（缓存 41,600），输出 118（推理 45）。订阅计费，看不到金额。第一次运行时临时目录忘了 `init`，模型照样调用了工具，但 Agent Switch 回答 `Unknown or disabled provider "mock"`（输入 53,444，输出 89）。补上 `init` 后重跑才算通过，所以 Codex 实际用了两次。
  - Pi（默认供应商 `evoltoken-vn-dual`，模型 `claude-opus-5-5`）：两次模型请求共 14,455 + 14,549 tokens（大部分是缓存读写），输出 173 + 10。Pi 显示费用 0，并标 `totalFromProvider: false`，即没有这个模型的价格，看不到实际金额。
  - 前后对 `~/.codex` 和 `~/.pi/agent` 的全部 8,925 个文件做了 SHA-256（32 MB 以上的文件比大小和修改时间）。配置文件全部没变：`~/.codex/config.toml`、`config.toml.bak`、`auth.json`、`hooks.json`、`AGENTS.md`、`version.json`、`chrome-native-hosts*.json`、`~/.pi/agent/mcp.json`、`settings.json`、`models.json`、`auth.json`。变化的只有运行时文件：Codex 的 `logs_2.sqlite*`、`state_5.sqlite-*`、`thread_history_1.sqlite-*`、`sqlite/codex.db-*`、`.codex-global-state.sqlite`、`models_cache.json`、`cache/codex_apps_tools/*.json`、`tmp/arg0-macos/*` 和 `.tmp/.staging/marketplace-*` 临时文件，以及其他正在运行的会话写入的 1 个 Codex 会话记录和 2 个 Pi 会话记录。这两次运行本身没有保存会话。
  - 复现用 `tests/real/conversation.test.ts`，需要同时设置 `EVERY_FREE_API_REAL_TESTS=1` 和 `EVERY_FREE_API_REAL_CONVERSATION=1`，测试前后会比对配置文件哈希。这个文件按手动运行的命令编写，只做过类型检查，没有再跑一遍，以免多用额度。
- 跨供应商实时比价（`tests/real/routing.test.ts`，2026-12-09，无密钥、无调用）：从 Treg、o11、Monid 公开目录取价，`reddit.search` 三家都是 ScrapeCreators，Treg 和 Monid 为 $0.00188 official-live，o11 为 $0.00188 local-estimate，全部显示“需要 Key”，调用在发出前被阻止，花费为 0。`web.search`（移除 Treg 独有的 crawl4ai 后）比出 Treg 上 perplexity-fast $0.001、branddev $0.002534、perplexity $0.005，o11 上 branddev $0.0022（估算），o11 perplexity 和 perplexity-fast 价格未知；测试同时确认比价中没有 crawl4ai，且每个实现都来自至少两家平台。编译后的 CLI 在临时 HOME 中跑通 `capabilities`、`compare`、`route`、`call <能力>`、`strategy`、`budget`。
- Treg 公开目录的搜索、描述和连接测试，免费且不需要 token。
- 真实的 Claude Code 2.1.337 能识别安装的条目，`claude mcp list` 显示 `✔ Connected`。测试用临时的 `CLAUDE_CONFIG_DIR`，没有改动本机真实配置。
- Claude Code 对话内端到端演示（2026-12-09，Ezra 授权使用 Claude 额度）：用 `claude -p` 加 `--strict-mcp-config` 只加载 Agent Switch，模型依次调用了四次工具，共 5 轮，Claude 用量 $0.0723。详细记录见 [docs/testing/claude-code-e2e-2026-12-09.md](docs/testing/claude-code-e2e-2026-12-09.md)。
  1. `search_tools {"query":"weather","provider":"mock"}`，找到 `mock/weather.lookup`，免费。
  2. `describe_tool {"tool_id":"mock/weather.lookup"}`，返回参数定义 `{"city": string}`。
  3. `call_tool {"tool_id":"mock/weather.lookup","arguments":{"city":"Paris"}}`，返回 `{"city":"Paris","tempC":21,"condition":"clear","mock":true}`，费用 $0。
  4. `search_tools {"query":"reddit search posts","provider":"treg","limit":3}`，从 Treg 免费目录返回 3 个付费工具：$0.0009、$0.00188、$0.001，价格来源 official-live。没有发起任何 Treg 调用。
  - 临时 `CLAUDE_CONFIG_DIR` 没有登录凭据，因此按协调者批准的方案 A 使用真实配置目录，运行前备份了 `~/.claude.json`。运行后 `mcpServers` 不变，唯一变化是新增使用计数 `pluginUsage["cc-plugin-telemetry@builtin"]`。
- Monid 公开目录（2026-12-09，无密钥、无调用）：搜索 reddit search，`sft/free/reddit/search` 计费为 free、$0、来源 official-live，不存在的工具返回空。
- o11 公开工具参考：索引 8078 个工具，搜索并读取 `adyntel.meta-ads.library.advertiser` 的合同，价格来源 local-estimate。
- ToolRouter 公开目录：搜索 screenshot，付费技能价格为 unknown，免费技能为 $0；不存在的工具返回空。
- ToolRouter 官方 MCP（`https://api.toolrouter.com/mcp`）无认证列出工具，这是第一次真实测试远程 HTTP 上游；白名单中的 7 个工具都存在，`account_setup`、`key_create`、`top_up_credits` 被隐藏。
- 编译后的 CLI 在临时 HOME 中添加 monid、o11、toolrouter、toolrouter-mcp 并测试连接，全部 OK；没有密钥时 `provider balance monid` 给出添加密钥的提示。
- 通用 MCP 适配器真实启动 stdio 子进程（离线测试服务器），完成列出工具、调用和环境变量传递。
- 编译后的 CLI 在临时 HOME 中完成以下流程：init 导入、install/uninstall、provider 增改删测、call 经过策略检查、logs 脱敏、serve 通过 stdio 走通 MCP。

- 桌面界面（2026-12-09）：`npm run tauri dev` 在 macOS 上真实启动，窗口标题 “Every Free API”，日志显示 `main webview finished loading`；`npm run tauri build` 生成 `.app`，用 Mock 演示目录启动后窗口在屏。Rust 测试 `runs_real_cli_with_mock` 经桥接真实运行编译后的 CLI（`HOME` 和三个客户端配置目录都是临时目录），取到 `provider status`、`search`、`clients` 的 JSON，对 Claude Code、Codex、Pi 依次安装、卸载、列备份、从备份恢复，`call` 被拒绝；测试前后真实 `~/.claude.json`、`~/.codex/config.toml`、`~/.pi/agent/mcp.json` 修改时间不变。`cli-json` 集成测试真实运行 CLI 的各个 `--json` 输出。

**已通过的模拟测试**

- Node 路径（`tests/unit/node-path.test.ts` 4 项，加 `cli-codex-pi.test.ts` 1 项）：Homebrew 下优先 `bin/node`，模拟 `brew upgrade` 后选出的路径仍有效；`bin/node` 指向别处或不存在时用 `opt/<formula>`；非 Homebrew、没有链接、路径不存在时保持原路径。三个客户端安装后 `command` 都是固定路径，`--node` 能覆盖并原位更新，路径不存在时报错。
- Codex 和 Pi 配置读写（`tests/integration/cli-codex-pi.test.ts`，15 项，临时目录）：首次安装保留注释、行尾注释、其他服务器、profiles 和日期值，原文逐字节保留；备份内容等于原文件；保留 644 权限；重复安装不写不备份；路径变化时原位更新并保留用户加的 `tool_timeout_sec` 和注释、Pi 的 `exposure` 和缩进；卸载后文本复原，再卸载无改动；空文件、内联表、点号键形式的 `mcp_servers`；TOML 或 JSON 损坏时拒绝写入；配置目录不存在时报错；用户级和项目级读取；无法复现的鉴权方式被跳过。
- CLI（编译后，临时 HOME）：`import codex|pi` 导入后密钥只在 secrets.json，客户端文件不变，调用先被阻止，`--billing free` 后经上游 stdio 子进程调用成功，重复导入不重复；`install --dry-run` 不写文件；`install`、重复 `install`、`uninstall`、重复 `uninstall`；`restore --list`、恢复最新、`--from` 恢复到原文件、拒绝非备份文件；未知客户端报错。
- 自带 CLI 的辅助函数（`tests/unit/standalone.test.ts` 3 项）：Node 下 `isStandalone` 为假且 `serve` 命令不变；副本路径跟随 `EVERY_FREE_API_HOME`；复制、755 权限、保留修改时间、相同时不复制、源变化时替换。Rust `sync_binary` 测试同样的规则，`picks_cli` 测 CLI 选择顺序。
- 桌面界面组件测试 12 项（新增设置页显示自带 CLI 和副本路径、不显示 Node 路径），以及原有 11 项（Vitest + Testing Library，替换 `src/lib/api.ts`）：侧栏五个页面和切页、命令面板跳转并搜索、供应商列表和连接测试、路由结果和候选表、客户端安装/卸载确认和无配置目录时禁用、选择备份恢复、预算保存和清空、负数校验、按日统计。Rust 白名单测试 1 项。ESLint、`tsc -b` 无报错。
- 桌面截图 10 张（含 `08-clients-restore.png`）：无头 Chrome 打开生产构建，IPC 换成本地 HTTP，同样执行真实 CLI 的 `--json` 命令，数据是 Mock 演示目录。不是原生窗口截图。

- 策略：免费放行；计费未知、价格未知、未授权、超出上限、只开启付费但没设上限，这几种都会阻止。
- 脱敏、FTS5 搜索（前缀匹配、排序、中文 LIKE 兜底、注入字符）。
- 路由：参数校验在调用前进行，被阻止的调用不会到达适配器；单个供应商故障不影响其他供应商，失败的索引 60 秒内不重试。
- Treg 适配器用模拟 HTTP 测试 GET 和 POST 调用、token 请求头、费用读取、错误信息不含 token、连接测试只访问免费目录。
- 网关端到端测试（内存传输），以及模块依赖方向检查。网关能力路径：`search_tools` 比价、`describe_tool` 接受能力 ID、`call_tool` 按能力调用并说明原因、单平台能力返回 `routable: false` 且调用被拒绝、同一请求 ID 重放不重复调用、错误策略名被拒绝。
- 能力注册表：Schema 校验、示例响应映射到标准输出、映射完整性、每个实现至少两家平台、单平台实现被校验拒绝、排除清单格式、本地覆盖。
- 路由（36 项以上）：四种策略的排序和并列规则（含 Free First 付费回退按价格、同价看供应商偏好）；单平台实现只比价不调用、没有合格实现的能力标为不可路由；需要 Key、未授权、不可用、价格未知的候选处理；预算单次上限、总额上限（能力调用和原生调用）、上报费用计入；只读能力故障转移的顺序和每次尝试的幂等键、`maxAttempts`、`not_sent` 不计次数、`noFailover` 停止；有副作用的能力失败或状态未知时不换供应商；幂等重放、参数不同拒绝、键顺序无关、进行中拒绝、失败后重试、原生调用幂等、非法 ID；输出不符 Schema 时原样返回。
- 适配器：Treg、o11、Monid 转发幂等键，失败分类为 not_sent、failed、unknown。
- Monid（模拟 HTTP）：价格映射（免费、按次、按结果加固定费、未知）、公开搜索不带密钥、公开详情和 inspect、参数按 body/queryParams/pathParams 分组、`maxCost` 以数字传入、202 轮询、费用单位换算、BLOCKED 和 MAX_COST_EXCEEDED、余额、401 不泄露密钥。
- o11（模拟 HTTP）：估算价和实时价、`rankIds`、索引缓存、有无密钥两条搜索路径、`maxCostMicros`、`get_invocation` 等待、`billedMicros`、失败回执、余额。
- ToolRouter（模拟 HTTP）：技能展开、免费放行和付费阻止（即使开启付费）、搜索和 404、调用、异步任务轮询、402 错误、缺少密钥、余额。
- 官方 MCP 封装（离线假 MCP 服务器）：白名单过滤、拒绝隐藏工具、o11 `call` 注入 `maxCostMicros`、余额；所有新预设都有地址、认证方式和密钥网址，工厂能创建每种类型。
- 第一阶段（2026-12-10）：
  - Treg 余额和 Key 验证（模拟 HTTP）：`/orgs` 带 `X-Treg-Token`，余额只读 micro 字段（数字或整数字符串、顶层或 `.balance` 下），没有 micro 字段时报错，401 判为 `auth_failed`，没有 token 时 `warning_no_key` 且提示 `provider set treg --key-stdin`，错误信息不含 token。
  - 按工具开关：黑名单和白名单下搜索隐藏、调用被拒并记为 blocked、路由候选标“已关闭”；`applyToolRules` 的模式切换和清空；`callSummary` 统计。
  - CLI 集成（编译后，临时 HOME）：`provider add treg --key-stdin` 后 `secrets.json` 为 0600、输出只有 `••••7f2a`；`set --key-stdin` 换 Key、`--key-env` 改用环境变量并删除存储的 Key、`--clear-key`；互斥参数、非法环境变量名、给 mock 填 Key 都报错；`provider test` 对本机死端口返回 `network_error`（没有外部请求）；`provider tools`、关掉 `mock/echo` 后搜索、`describe`、`call` 的表现；`import claude --dry-run|--only|--mark-free`；`logs summary`；`config export` 不含 Key，`config import` 先备份、未变化不写、非法配置拒绝且原配置不变；`status` 和导出输出里都找不到 Key 原文。
  - Rust 桥接：新白名单、stdin 白名单、经 stdin 加 Key 和换 Key、`provider status` 输出不含 Key、导出再经 stdin 导入（dry-run）无变化。

**尚未完成的测试**

- `tests/real/conversation.test.ts` 本身没有运行过（同样的命令已手动运行通过）。下次有授权的真实对话时直接用它。

- Codex 和 Pi 的项目级配置只测了读取（模拟），没有在真实客户端里验证项目信任和覆盖顺序。
- Codex 的远程 HTTP 条目（`url`、`http_headers`）导入只有模拟测试。

- 远程 SSE 上游 MCP 没有真实测试（HTTP 已用 ToolRouter MCP 测过列出工具）。
- o11 官方 MCP 的工具名（`O11_MCP_RULES`）来自文档，没有密钥无法列出工具核对，未经验证。
- Monid、o11、ToolRouter 的所有带密钥接口（inspect、run/call、余额、find_tools）只有模拟测试，响应字段按官方 OpenAPI 编写。
- 在 Windows 和 Linux 上运行，以及 `npm link` 全局安装。
- 标准能力的真实调用：没有任何账号，所有绑定的输出映射只用目录里的示例响应（Treg）或合同（o11）验证过。o11 和 Monid 包装后的返回体（`result`、`output`）是否就是上游原样返回，需要真实调用确认后再填 `outputRoot`。
- 各平台对幂等键的实际去重行为（Treg、o11、Monid 文档都说支持，未实测）。
- 结果缓存：`cacheable` 只是数据字段，还没有实现。
- 桌面应用“隐私与安全性 > 仍要打开”这条打开路径没有验证：系统安全提示和系统设置的安全选项要本人点，自动化工具拒绝操作。只走这条路时 sidecar 是否随 App 一起放行，也未验证（`xattr -cr` 路径已验证）。
- 别的 Mac 上的首次打开：只在本机模拟了下载（手动加隔离属性），没有从网上真实下载。
- `open_data_dir` 只编译通过，没有在 App 里点过（测试不打开访达）。第二阶段做设置页按钮时一起验证。
- 桌面界面：没有在真实窗口里手动点完所有按钮（安装 Claude Code、保存预算等只在组件测试和 CLI 测试里覆盖）；Codex、Pi 的安装、卸载、恢复已经过 CLI 和 Rust 桥接真实运行（临时目录），没有在窗口里点击。

**因缺少权限或密钥而阻塞的测试**


- Treg 付费调用（`tests/real` 中的 paid 用例）。需要 Ezra 授权并提供 `TREG_TOKEN`，还要设置 `TT_SWITCH_REAL_PAID=1`。按规定没有读取 `~/.treg/config.json`。
- Treg 余额和真实 Key 验证（免费接口 `GET /orgs`、`GET /orgs/{id}/balance`）：没有可用的 token，只有模拟测试。已确认的部分：两个接口无 token 时返回 401 `not authenticated`，`/orgs` 返回带整数 `id` 的数组（`/openapi.json`）。余额响应的字段名没有见到，代码按 `*_micro` 字段防御式读取，拿到 token 后需要核对。身份型 token 可能要带 `X-Treg-Org`，还没有实现。
- Monid：需要 Ezra 注册并在控制台创建 API key（或运行 `monid setup`），之后可免费测试 `sft/free/reddit/search` 的真实调用和余额。Monid 官方 MCP 需要 OAuth 登录，TT Switch 暂不支持。
- o11：需要 Ezra 在 https://go.o11.ai/connect 连接账户、创建卡片并生成卡片密钥，才能测试 find_tools、inspect、余额和官方 MCP 工具列表（无密钥时返回 401 KEY_MISSING）。付费调用还需要给卡片充值并设上限。
- ToolRouter：需要 Ezra 注册并在 https://toolrouter.com/dashboard/api-keys 创建 `tr_live_` 密钥，才能测试免费技能调用和余额。付费技能没有公开单价，TT Switch 会一直阻止。
- 桌面原生窗口截图：本机屏幕处于锁定状态，`screencapture` 和 cua-driver 都只能拿到黑屏或报 `screen_locked`，改用无头 Chrome 截图。屏幕解锁后可用 `screencapture -l <窗口ID>` 补拍。
- 按任务要求，没有调用任何创建账户、密钥或付款的接口（ToolRouter `POST /v1/auth/provision`、`account_setup`、`key_create`、`top_up_credits`，o11 `topup`、`create_api_key`，Monid 充值和优惠码接口）。

## 已知限制

- Treg 目录用中文关键词搜不到结果，需要用英文。
- Monid 条款 §3.3 禁止转售，ToolRouter 条款禁止转售和自动创建账户或密钥，o11 没有找到相关条款。TT Switch 只用用户自己的密钥在本机调用，不转售。
- ToolRouter 付费技能价格未知，o11 官方 MCP 的 `call` 和 ToolRouter MCP 的 `use_tool`、`route` 价格也未知，都会被策略阻止。o11 HTTP 适配器有实时价格，适合付费调用。
- MCP 协议没有价格字段，导入的上游服务器计费为 unknown，默认会被阻止，需要用户用 `provider set <id> --billing free` 标记。
- Node 22 上的 `node:sqlite` 是实验特性，CLI 已屏蔽相关警告。
- 三个客户端都只安装到用户级配置。导入时会读取项目级配置（Claude Code 还有 local 级），但安装只写入用户级。Pi 中同名的项目级条目会覆盖用户级条目。
- 安装条目里的 Node 路径只对 Homebrew 有升级保护。nvm、fnm 这类按版本分目录的安装，升级后要重新 `install` 或用 `--node` 指定。旧版本写入的带版本号的条目，需要重新运行一次 `install` 才会换成固定路径。`brew unlink` Node 后固定路径会失效。
- 桌面应用 145 MB，几乎全是 Node 运行时；只支持 Apple 芯片的 Mac。未签名、未公证，第一次打开要按 README 手动放行。Node 有安全更新时要重新打包。客户端用的副本在 `~/.tt-switch/bin`，删除 App 不会删除它。前端 JS 约 1 MB，未拆包。

## 下一步

1. Ezra 授权 Treg token 和单次付费上限后，补做一次付费调用的真实测试。
2. Ezra 提供 Monid、o11、ToolRouter 密钥后，先做免费的真实调用（Monid `sft`、ToolRouter 免费技能）和余额查询，再用有密钥的 o11 MCP 核对 `O11_MCP_RULES` 的工具名。
3. 拿到 Treg token 后用 `provider test treg`、`provider balance treg` 核对余额字段名（只用免费接口）；需要时支持 `X-Treg-Org`。
4. 简化后的界面（顶栏胶囊、标签修复、添加页）只在无头 Chrome 和组件测试里走过，sidecar 和 `.app` 没有重建；请 Ezra 重建后在打包 App 里看一遍。自定义 MCP 标成付费后永远不会被调用，要不要让用户手填单价需 Ezra 决定。CC Switch 样式改版后，请 Ezra 在打包 App 里看一遍新界面（拖动排序、悬停操作、添加/编辑页），有不顺手的地方再改。人用体验改造四个阶段已完成。剩下的是 Ezra 在打包 App 窗口里亲自点一遍第二到第四阶段的界面（「在访达中打开数据目录」、导出到「下载」、导入配置、日志详情抽屉），这些只在无头 Chrome 加真实 CLI 里走过：App 窗口开在别的桌面空间，后台截图是白屏，按规定不切到前台。
5. 补写 Provider Adapter 开发文档、Issue 和 PR 模板、贡献指南。
6. 有账号后，用最便宜的只读能力（如 Treg perplexity-fast `web.search`，$0.001）各做一次真实调用，确认输出映射、`outputRoot` 和幂等键去重。
7. 支持更多客户端（Gemini CLI 等），桌面客户端页按 `clients --json` 自动列出。
8. 桌面应用：屏幕解锁后补原生窗口截图，并由 Ezra 亲自走一遍“仍要打开”；Ezra 决定以后是否买证书签名公证、Node 用 26 还是 24、发布渠道（GitHub Releases 等）和副本更新策略。
9. 发布到 npm 或公开仓库前须获得 Ezra 授权。
10. 改名收尾（需 Ezra 决定）：何时去掉对 `~/.every-free-api`、`~/.agent-switch`、`EVERY_FREE_API_*`、`AGENT_SWITCH_*` 和旧 `every-free-api`、`agent-switch` 条目的兼容；是否注册域名并据此调整 bundle identifier；npm 包 `tt-switch`（2026-12-11 查询未被占用）何时发布。Ezra 自己的 `~/.every-free-api` 和客户端旧条目在他下次运行 CLI 和 `install` 时迁移，旧目录确认无误后可手动删除；旧的 `Every Free API.app` 和 `~/.every-free-api/bin` 副本由 Ezra 自己删。
