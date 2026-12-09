# Agent Switch 项目状态

更新于 2026-12-09（新增 macOS 桌面界面预览版，见 ADR 0004；此前为标准能力、跨供应商比价路由、预算和幂等）。v0.1 已能在本地运行，代码已提交到本地 Git，未推送，也没有远端。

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
- 标准能力和比价路由（[ADR 0002](docs/adr/0002-capabilities-and-routing.md)）：
  - 能力数据放在 `registry/`：`web.search`、`web.scrape`、`reddit.search`、`youtube.get_transcript`，各有输入输出 Schema、参数映射、输出映射和 `sideEffect`、`safeRetry`、`cacheable` 标记。用户可在 `~/.agent-switch/registry/` 放同 ID 文件覆盖。
  - 只收录调用同一上游、参数一致、且至少两家平台都提供的实现，每个绑定写明核验级别（contract+example、contract、docs-summary）和证据。被排除的 22 个工具及原因见 `registry/excluded.json`，其中 2 个是只有 Treg 收录的 crawl4ai（`web.search`、`web.scrape`），标 `rule: single-platform`。注册表 Schema 要求每个实现至少两家平台；路由里单平台实现标 `single_platform`，只比价不调用；没有合格实现的能力保留定义，标为不可路由（`routable: false`），调用直接拒绝。目前四个能力都可路由。
  - 四种确定性策略：Free Only、Free First（默认）、Lowest Cost、Manual。Free First 没有可用的免费工具时，付费工具按价格从低到高回退，与 Lowest Cost 相同；同价时看供应商偏好顺序，再看价格来源和工具 ID。价格来源标为 official-live、local-estimate、manual 或 unknown；价格未知的工具不会被自动选中付费调用；没有密钥的供应商在比价中显示“需要 Key”，从不调用。
  - 预算：全局单次上限和总额上限（按日、月或全部），超出时在调用前阻止；单次上限取全局和供应商上限中较小的值并传给平台。
  - 幂等：每次调用有请求 ID（可自带），同一 ID 已成功时直接返回上次结果，不再发送；进行中或状态未知时拒绝重发；失败后可用同一 ID 重试。每次尝试把 `as-<请求ID>-<序号>` 作为幂等键发给 Treg（`Idempotency-Key`）、o11（`idempotencyKey`）和 Monid（`idempotency-key`）。
  - 故障转移：只读能力按顺序换供应商并写日志；有副作用的能力或执行状态未知的调用不自动换。
  - MCP：`search_tools` 返回 `capabilities` 比价，`describe_tool` 接受能力 ID，`call_tool` 支持 `capability`、`strategy`、`providers`、`request_id` 并返回选中的供应商和原因。原生调用不变。
  - 顺带修复：o11 公开工具参考的入参解析；`requires_adapter` 的 o11 工具标为不可用。
- 命令行包括 `init`、`provider presets|add|list|set|test|balance|remove`、`import claude`、`install|uninstall claude`、`index`、`search`、`describe`、`call`（工具或能力）、`capabilities`、`compare`、`route`、`strategy`、`budget show|set`、`logs`、`serve`。
- 已写好中英文 README 和 Apache-2.0 许可证。
- 桌面界面（`apps/desktop`，[ADR 0004](docs/adr/0004-desktop-app.md)，组件清单 [CREDITS.md](apps/desktop/CREDITS.md)）：
  - 模板 create-tauri-ui 1.2.2（MIT），Tauri 2 + React + Vite。组件全部用 shadcn CLI 生成（radix-nova 样式，和 CC Switch 一样基于 Radix），效果用 Magic UI 的 number-ticker、border-beam、blur-fade（MIT），另有 lucide、sonner、cmdk、recharts、TanStack Query。没有手写基础组件。
  - 五个页面：供应商（状态、是否需要 Key、余额、连接测试）、工具与能力（搜索、按能力比价、所选供应商和原因，可切换策略）、客户端（Claude Code 一键安装/卸载，带确认；Codex、Pi 显示“即将支持”）、日志与花费（调用记录、花费、按日图表、预算上限）、设置（默认策略、预算、桥接信息）。另有 ⌘K 命令面板。
  - 连接方式：Rust 桥接（`src-tauri/src/bridge.rs`）运行已构建的 CLI 加 `--json`，参数前缀白名单只放行界面用到的命令。为此给 CLI 补了 `--json` 输出（`provider presets|status|test|balance`、`clients`、`install|uninstall`、`search`、`capabilities`、`route`、`strategy`、`budget`、`logs`），核心代码未改。`clients --json` 字段与 main 上的 ClientTarget 注册表一致（`id`、`label`、`supported`、`checkCommand`）。
  - 打包：`npm run tauri build` 生成未签名、未公证的 `Agent Switch.app`（4.7 MB，ad-hoc 签名）。不打包 Node 和 CLI，只能在构建它的机器和仓库目录使用。
  - 截图：`docs/screenshots/`，Mock 演示数据（`apps/desktop/scripts/demo-home.sh`），无密钥。

## 测试结果

运行 `npm test` 共 145 项通过，8 项真实测试默认跳过。运行 `npm run test:real` 共 7 项通过，1 项跳过（Treg 付费调用）。

**已通过的真实测试**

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

- 桌面界面（2026-12-09）：`npm run tauri dev` 在 macOS 上真实启动，窗口标题 “Agent Switch”，日志显示 `main webview finished loading`；`npm run tauri build` 生成 `.app`，用 Mock 演示目录启动后窗口在屏。Rust 测试 `runs_real_cli_with_mock` 经桥接真实运行编译后的 CLI（临时目录），取到 `provider status`、`search`、`clients` 的 JSON，`call` 被拒绝。`cli-json` 集成测试真实运行 CLI 的各个 `--json` 输出。

**已通过的模拟测试**

- 桌面界面组件测试 10 项（Vitest + Testing Library，替换 `src/lib/api.ts`）：侧栏五个页面和切页、命令面板跳转并搜索、供应商列表和连接测试、路由结果和候选表、客户端安装确认和 Codex/Pi 占位、预算保存和清空、负数校验、按日统计。Rust 白名单测试 1 项。ESLint、`tsc -b` 无报错。
- 桌面截图 9 张：无头 Chrome 打开生产构建，IPC 换成本地 HTTP，同样执行真实 CLI 的 `--json` 命令，数据是 Mock 演示目录。不是原生窗口截图。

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

**尚未完成的测试**

- 远程 SSE 上游 MCP 没有真实测试（HTTP 已用 ToolRouter MCP 测过列出工具）。
- o11 官方 MCP 的工具名（`O11_MCP_RULES`）来自文档，没有密钥无法列出工具核对，未经验证。
- Monid、o11、ToolRouter 的所有带密钥接口（inspect、run/call、余额、find_tools）只有模拟测试，响应字段按官方 OpenAPI 编写。
- 在 Windows 和 Linux 上运行，以及 `npm link` 全局安装。
- 标准能力的真实调用：没有任何账号，所有绑定的输出映射只用目录里的示例响应（Treg）或合同（o11）验证过。o11 和 Monid 包装后的返回体（`result`、`output`）是否就是上游原样返回，需要真实调用确认后再填 `outputRoot`。
- 各平台对幂等键的实际去重行为（Treg、o11、Monid 文档都说支持，未实测）。
- 结果缓存：`cacheable` 只是数据字段，还没有实现。
- 桌面界面：没有在真实窗口里手动点完所有按钮（安装 Claude Code、保存预算等只在组件测试和 CLI 测试里覆盖）；Codex、Pi 的安装要等 main 合并后再测。

**因缺少权限或密钥而阻塞的测试**

- Treg 付费调用（`tests/real` 中的 paid 用例）。需要 Ezra 授权并提供 `TREG_TOKEN`，还要设置 `AGENT_SWITCH_REAL_PAID=1`。按规定没有读取 `~/.treg/config.json`。
- Monid：需要 Ezra 注册并在控制台创建 API key（或运行 `monid setup`），之后可免费测试 `sft/free/reddit/search` 的真实调用和余额。Monid 官方 MCP 需要 OAuth 登录，agent-switch 暂不支持。
- o11：需要 Ezra 在 https://go.o11.ai/connect 连接账户、创建卡片并生成卡片密钥，才能测试 find_tools、inspect、余额和官方 MCP 工具列表（无密钥时返回 401 KEY_MISSING）。付费调用还需要给卡片充值并设上限。
- ToolRouter：需要 Ezra 注册并在 https://toolrouter.com/dashboard/api-keys 创建 `tr_live_` 密钥，才能测试免费技能调用和余额。付费技能没有公开单价，agent-switch 会一直阻止。
- 桌面原生窗口截图：本机屏幕处于锁定状态，`screencapture` 和 cua-driver 都只能拿到黑屏或报 `screen_locked`，改用无头 Chrome 截图。屏幕解锁后可用 `screencapture -l <窗口ID>` 补拍。
- 按任务要求，没有调用任何创建账户、密钥或付款的接口（ToolRouter `POST /v1/auth/provision`、`account_setup`、`key_create`、`top_up_credits`，o11 `topup`、`create_api_key`，Monid 充值和优惠码接口）。

## 已知限制

- Treg 目录用中文关键词搜不到结果，需要用英文。
- Monid 条款 §3.3 禁止转售，ToolRouter 条款禁止转售和自动创建账户或密钥，o11 没有找到相关条款。agent-switch 只用用户自己的密钥在本机调用，不转售。
- ToolRouter 付费技能价格未知，o11 官方 MCP 的 `call` 和 ToolRouter MCP 的 `use_tool`、`route` 价格也未知，都会被策略阻止。o11 HTTP 适配器有实时价格，适合付费调用。
- MCP 协议没有价格字段，导入的上游服务器计费为 unknown，默认会被阻止，需要用户用 `provider set <id> --billing free` 标记。
- Node 22 上的 `node:sqlite` 是实验特性，CLI 已屏蔽相关警告。
- 只支持 Claude Code 用户级配置。导入时会读取 local 和 project 级配置，但安装只写入用户级。
- 桌面应用依赖本机 Node 和仓库里的 `dist/cli/index.js`，不能单独分发；未签名，别的 Mac 打开会被 Gatekeeper 拦截。前端 JS 约 1 MB，未拆包。

## 下一步

1. Ezra 授权 Treg token 和单次付费上限后，补做一次付费调用的真实测试。
2. Ezra 提供 Monid、o11、ToolRouter 密钥后，先做免费的真实调用（Monid `sft`、ToolRouter 免费技能）和余额查询，再用有密钥的 o11 MCP 核对 `O11_MCP_RULES` 的工具名。
3. 为 Treg 实现余额查询（`GET /orgs/<id>/balance`）。
4. 补写 Provider Adapter 开发文档、Issue 和 PR 模板、贡献指南。
5. 有账号后，用最便宜的只读能力（如 Treg perplexity-fast `web.search`，$0.001）各做一次真实调用，确认输出映射、`outputRoot` 和幂等键去重。
6. 支持更多客户端（Codex、Gemini CLI）。main 的 Codex/Pi 合并后，桌面客户端页无需改动即可启用。
7. 桌面应用：屏幕解锁后补原生窗口截图；Ezra 决定分发方式（打包 Node sidecar 还是要求先装 CLI）和是否签名公证。
8. 发布到 npm 或公开仓库前须获得 Ezra 授权。
