# Every Free API 桌面端与 CLI 人机交互修改方案

> 改名说明：项目已于 2026-12-11 再次改名为 **TT Switch**（命令 `tt-switch` / `ttsw`，数据目录 `~/.tt-switch`，环境变量 `TT_SWITCH_HOME`，MCP 服务名 `tt-switch`）。本文是改名前的记录，正文中的旧名（Agent Switch、Every Free API 及对应的命令、目录、环境变量）保持原样。新旧名称对照和迁移方式见 [ADR-0006](../adr/0006-rename-tt-switch.md)。

Every Free API 当前的桌面应用只是命令行数据的只读看板，普通用户无法在界面里添加供应商、填写 API Key、授权付费额度、开关工具或导入已有客户端配置。本方案在按新用户流程完整走查桌面端与 CLI、并对照 CC Switch v1.0 至 v3.5 演进做法后，提出一套以「打开即用、全程免终端、默认安全」为目标的修改方案。

本文只做评审与设计，不修改代码。落地需先确认第 9 节列出的 6 项决策。

---

## 1. 现状走查与问题清单

本次走查使用完全隔离的临时目录（`EVERY_FREE_API_HOME`、`HOME`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`PI_CODING_AGENT_DIR` 均指向 `/tmp` 下的空目录），未读取或修改本机任何真实配置和密钥，未产生任何付费调用。走查路径为：首次打开应用 → 添加 Treg / Monid / o11 / ToolRouter 四个需要 Key 的供应商 → 填 Key、测连接、查余额 → 授权付费并开关工具 → 安装到 Claude Code。

### 1.1 致命阻断问题（不改无法完成核心任务）

| 编号 | 所在页面 / 命令 | 用户想做什么 | 现在为什么做不到 | 证据 |
|---|---|---|---|---|
| P1 | 供应商页（首次打开） | 第一次打开 App，开始配置第一个供应商 | 界面显示空表格，只给出一行终端指令：`还没有供应商。在终端运行 every-free-api init 或 every-free-api provider add`。右上角只有「刷新」，没有「添加供应商」或「开始引导」按钮，Rust 桥接白名单（`bridge.rs`）也禁止了 `init` 和 `provider add`。 | ![首次打开为空](assets/current-01-first-open-empty.png) |
| P2 | 供应商页 | 在界面里给 Treg、Monid、o11、ToolRouter 填写 API Key | 表格里只显示红色徽章「需要 Key」，点击无反应；没有输入框、没有编辑弹窗、也没有跳转到各平台申请 Key 的链接（尽管后端 `PRESETS` 已经录入了每个平台的 `signupUrl`）。「余额」列的「查询」按钮在缺 Key 时处于禁用态，用户无路可走。 | ![四个供应商缺 Key](assets/current-04-providers-no-key.png) |
| P3 | CLI `provider set` 与出错提示 | 添加供应商后再补填或更换 API Key | 即使退回命令行，`every-free-api provider set <id>` 也没有 `--key-stdin`、`--key-env` 或 `--clear-key` 选项，无法修改已有供应商的 Key、名称或接口地址。更糟的是，缺少 Key 时调用 `provider balance monid` 报错提示用户运行 `every-free-api provider add monid --key-stdin`，但该命令会直接失败并报错 `Provider "monid" already exists`。用户只能先 `provider remove`（丢失已设额度）再重加，或手改 `config.json` 与 `secrets.json`。 | 走查实测输出（见 1.3） |
| P4 | 供应商页 / 工具与能力页 | 在界面里授权付费调用、设置单次上限、启停供应商或删除供应商 | `bridge.rs` 禁止 `provider set` 和 `provider remove`。用户在界面里无法开启/关闭某家供应商的付费授权、无法设单次上限、无法把导入的 MCP 标为免费、无法启用/停用或删除供应商。能力比价表里直接把英文 CLI 指令暴露给用户：`The user can allow them with: every-free-api provider set mock --allow-paid --max-cost-usd <usd>`。 | ![能力比价英文提示](assets/current-05-tools-compare-no-key.png) |
| P5 | 工具与能力页 / 核心层 | 选择允许或禁止 Agent 使用哪些具体工具 | `ProviderConfig`（`src/core/types.ts`）尚未实现工具级白名单/黑名单（`PROJECT_BRIEF.md` 第 13 节已规划），CLI 和界面都没有开关单个工具的能力。用户只能在「整家供应商全开」和「整家全关」之间二选一。 | 代码核对 `src/core/types.ts` |

### 1.2 严重体验问题（能走通但明显反人类）

| 编号 | 所在页面 / 命令 | 用户想做什么 | 现在为什么做不到 / 卡在哪里 | 证据 |
|---|---|---|---|---|
| P6 | 工具与能力页（能力比价 / 工具搜索） | 查看工具参数说明、按免费筛选、理解为什么选中某家供应商 | 1) 空白态进入能力比价直接显示「没有可调用的供应商」，没有任何跳转到供应商页的引导按钮；2) 搜索结果表不能点击查看参数定义（`describe` 未接入桥接），也不能按供应商或「仅免费」过滤；3) 没有提醒用户 Treg / Monid / o11 / ToolRouter 需用英文关键词搜索；4) 路由说明与拒绝原因全是英文原句。 | ![空态能力比价](assets/current-02-empty-tools-compare.png) |
| P7 | 供应商页「测试连接」 | 验证刚填好的 API Key 是否有效、能正常调用 | 1) Monid / o11 / ToolRouter 在**没有配置 Key** 时，`testConnection()` 仍返回 `ok: true`（因为公开目录可达），桌面端弹出绿色成功提示 `monid 连接正常`，容易误导用户以为已经能调用；2) Treg 即使配了 Token，`testConnection()` 也不校验 Token 有效性，且不支持查余额。 | 代码核对 `src/adapters/*.ts` |
| P8 | 客户端页 | 一键把 Claude Code / Codex / Pi 里原有的 MCP 服务器导入到 Every Free API | `import claude|codex|pi` 仅存在于 CLI 且无 `--json` 输出，被 `bridge.rs` 拦截。新用户如果先点「一键安装」，并没有入口把原有 MCP 迁移进来。此外，配置文件路径在卡片中直接按字符折行（如 `clau\nde.json`），可读性差；检查命令（如 `claude mcp list`）无法一键复制。 | ![空态客户端页](assets/current-03-empty-clients.png) |
| P9 | 设置页（默认路由策略） | 选择「手动顺序」后调整供应商优先级和最多尝试次数 | 界面选中「手动顺序」时，下方说明写着「按设置里的供应商顺序依次尝试」，但整个页面里根本没有编辑 `providerOrder` 和 `maxAttempts` 的控件，只能回终端运行 `every-free-api strategy --order ...`。 | ![设置页缺供应商顺序](assets/current-06-settings-manual.png) |
| P10 | 日志与花费页 & 设置页 | 看懂花费构成、排查某次拦截原因、导出备份配置 | 1) 「预算上限」表单在「日志与花费」和「设置」两页重复出现，维护口径容易混淆；2) 每日调用柱状图在只有 1 天数据时渲染成一整条横跨全宽的粗色块，缺少图例和纵轴数值；3) 日志表格的「说明」列截断英文报错且无法点击展开详情，也缺少按状态/供应商筛选和按供应商汇总花费；4) 没有配置导入导出功能。 | ![日志与花费页](../screenshots/05-logs-spend.png) |

### 1.3 新用户 CLI 走查实测摘要

在隔离目录中按普通用户直觉依次执行命令，记录到以下 4 处典型卡点：

1. **首次运行无引导**：执行 `every-free-api provider status` 只返回 `No providers. Run: every-free-api init`，但 `init` 默认只加 Mock 供应商并导入 Claude Code 的 MCP，不引导添加 Treg / Monid / o11 / ToolRouter。
2. **添加与填 Key 强耦合**：运行 `every-free-api provider add monid` 后默认绑定环境变量 `env:MONID_API_KEY (not set)`。如果随后想改成粘贴 Key 存本地，`provider set monid` 不支持填 Key；按 `provider balance monid` 的报错提示运行 `provider add monid --key-stdin` 又会因 ID 冲突失败。
3. **付费授权报错门槛高**：运行 `every-free-api provider set treg --allow-paid` 直接报错 `--allow-paid needs --max-cost-usd <usd>`，不提供交互式询问或推荐值提示。
4. **界面与 CLI 能力割裂**：目前只能靠终端或手改文件完成的操作包括：初始化、添加/编辑/删除供应商、填写或更换 Key、开启付费与单次上限、标记 MCP 为免费、从客户端导入已有 MCP、设置供应商优先顺序、查看工具参数、管理配置导入导出。

---

## 2. CC Switch 前几个版本的做法与借鉴

依据项目原则「CC Switch 前几个版本做了什么我们就做什么」，查阅本地只读参考库 `references/cc-switch` 的早期提交（`v1.0.0` 到 `v3.5.0`）及当前实现，提炼出与我们直接对应的 7 条设计经验。

| CC Switch 版本与提交 | 具体做法 | 对应的 Every Free API 改法 |
|---|---|---|
| v1.0.0 – v1.0.1（`e0a9c1ab4`、`7ffd03e03`） | 首版第一天就有供应商列表、添加、切换；第二天立即补上「编辑供应商」和「密码显示/隐藏切换」。 | 供应商页把「添加」「编辑/填 Key」「启用开关」「删除」作为第一优先级，API Key 输入框默认密码遮罩并带眼睛图标切换。 |
| v1.0.5（`ca5035696`） | 做过后台自动轮询检测，一天后主动删除，理由是「专注核心功能」。 | 不做后台定时轮询测试或高频刷余额；只在「保存 Key 后」「用户手动点测试连接/刷新余额」时发起免费只读请求。 |
| v1.0.8（`9541970d1`、`0cfd65cb9`） | 首次启动发现供应商列表为空时，自动导入当前配置或展示空状态引导，不让用户面对死表格。 | 首次打开 App 且 0 供应商时，直接展示「快速开始」引导卡片：一键扫描导入已有客户端 MCP、一键从预设添加工具平台、一键安装到客户端。 |
| v2.0.0 – v2.0.3（`fe71373e7`、`0c7043154`、`654a4745d`） | 抽出预设供应商按钮（带选中态），点选预设后自动填好名称、接口地址、官网，并在最显眼处给出单个 **API Key 快速输入框**（占位符直接写「只需要填这里，下方配置会自动填充」）。 | 添加供应商弹窗顶部做成「预设快选按钮组」（Treg、Monid、o11、ToolRouter、自定义 MCP、Mock）。选中预设后，用户核心只需填 API Key 一栏；接口地址、ID、环境变量模式收进「高级设置」折叠区。 |
| v3.3.0 – v3.4.0（CHANGELOG） | 在 API Key 输入框旁增加「获取 API Key」外链按钮，直接用系统浏览器打开对应平台控制台。 | 复用 `PRESETS` 里已有的 `signupUrl` 和已安装的 `tauri-plugin-opener`，在 Key 输入框右侧放「去获取 Key ↗」链接。 |
| v3.5.0（`ApiKeyInput.tsx`、`SettingsModal.tsx`、`import_export.rs`） | 1) Key 输入框显式关闭 `autoComplete`、`autoCorrect`、`autoCapitalize`、`spellCheck`（防止 macOS 自动把明文 Key 首字母大写）；2) 设置里提供一键导出/导入配置，导入前自动备份并保留最近 10 份；3) MCP 列表每行一个开关直接启停。 | 1) 照搬输入框属性细节；2) 设置页增加配置导入导出（默认**不含密钥**，避免误分享泄露）；3) 供应商列表和工具列表都用 `Switch` 直接启停。 |
| 全版本存储策略（`v1.0.8` JSON → `v3.7+` SQLite） | 始终把配置与 Key 存在本地 `~/.cc-switch/` 文件中，**没有把供应商 API Key 存进 macOS 钥匙串**（HEAD 里的 keyring 仅用于读取 Codex/OAuth 外部应用已存在钥匙串里的登录态）。 | 见第 5 节详细对比：未签名/ad-hoc 签名阶段继续采用 `~/.every-free-api/secrets.json`（0600 权限、独立于 `config.json`），避免每次更新弹出系统钥匙串授权弹窗导致无头 MCP 网关挂起。 |

---

## 3. 目标用户与核心任务

### 3.1 目标用户

使用 Claude Code、Codex 或 Pi 的日常开发者、研究者和独立创作者。他们知道自己想让 Agent 查网页、搜 Reddit、抓 YouTube 字幕或调外部 API，不想背 CLI 参数，也不想手改 `.json` / `.toml` 配置文件，同时担心 Agent 失控乱花钱。

### 3.2 六项最高频核心任务与完成标准

| 任务 | 用户目标 | 改后应达到的体验标准 |
|---|---|---|
| T1 首次使用引导 | 打开 App 后 3 分钟内跑通整个链路 | 0 终端命令。进入后看到 3 步进度条（1. 添加供应商 → 2. 装到客户端 → 3. 确认预算/免费优先），可跳过，随时可从帮助入口重看。 |
| T2 添加供应商并填 Key | 接入 Treg / Monid / o11 / ToolRouter 或自定义 MCP | 点「+ 添加供应商」→ 点选预设 → 粘贴 Key（或点外链去申请）→ 保存。已有供应商点「编辑 / 配置 Key」即可补填或更换，不丢原有配置。 |
| T3 测试连接与查余额 | 确认 Key 填对了，看清账户还剩多少钱 | 保存 Key 后可一键「测试连接并查余额」。缺 Key 时明确提示「目录可达，但未填 Key 无法调用」（警告色，不用绿色成功）；余额显示金额、来源和更新时间。 |
| T4 开关工具与付费额度 | 控制哪些工具给 Agent 用、单次最多花多少钱 | 供应商行内提供启用 `Switch`、付费授权开关与单次上限；工具页和供应商抽屉提供工具级开关（允许/禁用列表），免费工具默认可用，付费默认关闭。 |
| T5 装到客户端并导入旧配置 | 一键装到 Claude Code / Codex / Pi，并把原有 MCP 收归统一管理 | 客户端页每张卡片支持「一键安装/卸载」「导入已有 MCP」「恢复备份」「复制检查命令」。装好后无需再碰终端。 |
| T6 看花费与查拦截原因 | 随时知道花了多少、哪家贵、哪次调用被拦及原因 | 花费页按周期看总花费、各供应商花费占比、调用趋势；点击任意日志行看中文拦截原因，并给出一键修复入口（如「去配置 Key」「去调整上限」）。 |

---

## 4. 逐页修改方案与线框图

保留现有 5 个主导航页（供应商、工具与能力、客户端、日志与花费、设置），不强行新增顶层导航，降低认知负担。首次使用时在「供应商」页顶部以可关闭的引导卡片呈现，完成后自动收起。

### 4.1 首次使用引导（内嵌在供应商页顶部）

- **触发条件**：当前没有任何已配置 Key 且启用的供应商，或尚未安装到任何客户端（用户点「暂不提示」后记入 `localStorage`，不再强弹）。
- **内容**：3 步清晰进度，每步带完成勾选和直接操作按钮：
  1. **添加至少一个工具供应商**：按钮「添加供应商」（打开添加弹窗）、「从客户端导入已有 MCP」（若检测到 Claude Code / Codex / Pi 中有未导入的 MCP 服务器则高亮）。
  2. **安装到 AI 客户端**：显示本机检测到的客户端（Claude Code / Codex / Pi），支持一步跳转或直接点「安装到 Claude Code」。
  3. **确认花费保护**：默认已开启「免费优先」且未授权任何付费调用，展示状态「当前不会产生任何费用」，附链接「调整策略与预算」。

```text
+-----------------------------------------------------------------------------+
| 快速开始 · 3 步让 Agent 用上工具                       进度 1/3   [收起]    |
| [========........................]                                          |
|                                                                             |
|  (✓) 1. 添加供应商        已添加 Monid（已填 Key）          [继续添加]       |
|  (2) 2. 装到 AI 客户端      检测到 Claude Code、Codex 未安装  [去一键安装 ->]  |
|  (3) 3. 花费保护（已默认开启）默认「免费优先」，付费已拦截   [查看预算]       |
+-----------------------------------------------------------------------------+
```

---

### 4.2 供应商页（`apps/desktop/src/pages/providers.tsx`）

这是改幅最大的页面，从「只读状态表」改为「供应商与密钥管理中心」。

#### 新增元素与交互

1. **页头操作区**：主按钮 **`+ 添加供应商`**（`Button` default）、次按钮「导入 MCP」（打开导入弹窗）、图标按钮「刷新」。
2. **顶部统计卡片（保留 4 张，可点击筛选）**：全部供应商、已启用、缺少 Key（>0 时高亮警告色，点击仅看缺 Key 项）、已授权付费。
3. **空状态（0 供应商）**：去掉终端命令提示！改为 `Empty` 组件，文案为「还没有添加任何工具供应商」，给出三个直接入口：
   - 主按钮「+ 添加供应商」
   - 次按钮「从 Claude Code / Codex / Pi 导入 MCP」
   - 幽灵按钮「添加 Mock 体验数据（离线免费）」（替代用户手敲 `every-free-api init`）
4. **供应商列表（保留表格或升级为高信息密度行）**：每行新增：
   - **启用开关**（`Switch`）：直接启停，调用 `provider set <id> --enable/--disable`。
   - **Key 状态**：
     - 缺 Key：显示红色按钮样式徽章「去填 Key」（点击直接打开编辑弹窗并自动聚焦到 Key 输入框）。
     - 已存本地：显示 `已配置 (••••7f2a)`；环境变量模式显示 `环境变量 TREG_TOKEN（已生效 / 未设置）`。
   - **计费与付费额度**：显示「仅免费」或「允许付费 ≤ $0.05/次」，点击可直接打开编辑弹窗里的额度区；导入的未知计费 MCP 显示黄色提示「计费未知·点此设置」。
   - **余额列**：有 Key 且支持查余额时，支持单个点击查询或页头一键「刷新全部余额」，查询后显示 `$12.40` 及 `刚刚`；缺 Key 时显示灰色「填 Key 后可查」而非让人困惑的禁用按钮。
   - **操作列**：「测试连接」按钮 + `DropdownMenu`（`...`）：编辑 / 配置 Key、管理可用工具、打开官网控制台（`signupUrl`）、删除供应商（二次 `AlertDialog` 确认，说明会同时删除该供应商保存的本地 Key）。
5. **「添加 / 编辑供应商」弹窗（`Dialog`）**：
   - **Step 1 预设快选区**（添加模式展示，类似 CC Switch `PresetSelector`）：两排卡片/按钮：
     - 常用工具平台：`Treg`、`Monid`、`o11`、`ToolRouter`
     - 其他：`自定义 MCP 服务器`、`o11 官方 MCP`、`ToolRouter 官方 MCP`、`Mock（离线测试）`
   - **Step 2 表单核心区（点选预设后只露必要项）**：
     - 预设简介一行 + 价格/特点标签（例如 ToolRouter 直接提示「免费技能可用，付费技能因无公开单价会被自动拦截」）。
     - **API Key 输入框**（需要 Key 的预设显示）：
       - 左侧标签 `API Key`，右侧外链按钮 `去 Monid 获取 Key ↗`（调用系统浏览器打开 `signupUrl`）。
       - 默认 `type="password"` 遮罩，尾部放「显示/隐藏」眼睛图标按钮；关闭 `autoComplete`/`autoCorrect`/`autoCapitalize`/`spellCheck`。
       - 编辑已有 Key 时，占位符显示 `已保存（••••7f2a），留空保持不变`，下方附「清除已保存 Key」小按钮。
       - 凭据方式切换（`RadioGroup` 或折叠进高级）：默认「保存在本机（推荐，加密权限 0600）」/「从环境变量读取（如 `MONID_API_KEY`）」。
     - **付费调用控制区**（每个平台独立）：
       - `Switch`「允许付费调用」（默认关闭，提示「关闭时仅允许免费工具，不会扣费」）。
       - 打开后立即展开「单次调用上限（USD）」输入框，提供常用快捷筹码按钮（`$0.01`、`$0.05`、`$0.10`、`$0.50`），必填且校验 `>= 0`。
       - 若是自定义 MCP 服务器：改为展示「计费方式」单选（免费 / 付费 / 未知）+ 传输方式（stdio 命令与参数、HTTP/SSE 地址）+ 环境变量 / 请求头键值对编辑器（值默认密码遮罩）。
     - **高级设置（`Collapsible`，默认收起）**：显示名称、自定义 ID（添加时可改）、自定义接口地址（Endpoint Override）。
   - **底部按钮**：「取消」、「测试连接」（可选，保存前/后一键验证）、「保存」（主按钮）。
6. **出错与状态提示优化**：
   - 缺 Key 时点「测试连接」：不再弹绿色成功！改为 `toast.warning("Monid 公开目录可达，但尚未填写 API Key，无法调用工具")`，并附 Toast Action 按钮「立即填 Key」。
   - HTTP 401：明确提示「API Key 无效或已过期，请检查是否有多余空格」，而不是 raw `HTTP 401`。

#### 线框图：供应商页与添加弹窗

```text
+-----------------------------------------------------------------------------+
| 供应商                                  [导入 MCP]  [↻]  [+ 添加供应商]      |
| 管理工具平台与 MCP 服务器的 API Key、余额和付费上限。                        |
+-----------------------------------------------------------------------------+
| [ 全部 4 ]       [ 已启用 3 ]      [ 缺少 Key 1 ! ]     [ 已授权付费 1 ]     |
+-----------------------------------------------------------------------------+
| 启用 | 供应商          | Key 状态            | 付费额度         | 余额   | 操作 |
|------+-----------------+---------------------+------------------+--------+------|
| [●]  | Monid           | 已配置 ••••9a2c     | 允许付费 ≤ $0.05 | $14.20 | 测 ···|
|      | monid · HTTP    |                     |                  | 刚刚   |      |
|------+-----------------+---------------------+------------------+--------+------|
| [●]  | Treg            | [!] 去填 Key        | 仅免费（已拦截） | 不支持 | 测 ···|
|      | treg · HTTP     |                     |                  |        |      |
|------+-----------------+---------------------+------------------+--------+------|
| [○]  | Filesystem MCP  | 无需 Key            | [!] 计费未知     | 不支持 | 测 ···|
|      | fs · 导入自Claude|                    | 点此设为免费     |        |      |
+-----------------------------------------------------------------------------+

               +------------------ 添加供应商 ------------------+
               | 选择预设                                       |
               | [ Treg ]  [*Monid*]  [ o11 ]  [ ToolRouter ]   |
               | [ 自定义 MCP ] [ o11 MCP ] [ ToolRouter MCP ]  |
               |                                                |
               | ⓘ 4,400+ 数据接口，含免费 sft 工具，支持查余额 |
               |                                                |
               | API Key                       [去 Monid 获取↗] |
               | [ ••••••••••••••••••••••••••••••••  (👁) ]     |
               | 仅存本地 ~/.every-free-api/secrets.json (0600) |
               |                                                |
               | 付费调用权限                                    |
               | [ ○ ] 允许付费调用（默认关闭，仅执行免费工具）   |
               |   单次调用上限: [$ 0.05  ]  [$0.01][$0.05][$0.1]|
               |                                                |
               | ▸ 高级设置（名称、ID、环境变量模式、自定义地址） |
               |                                                |
               |                       [ 取消 ]  [ 保存并测试 ] |
               +------------------------------------------------+
```

---

### 4.3 工具与能力页（`apps/desktop/src/pages/tools.tsx`）

让用户不仅能「看比价」，还能「选工具、看参数、修阻断」。

#### 新增元素与交互

1. **三个 Tab**：「工具浏览与开关」（默认或第二顺位）、「能力比价」、「已禁用规则（N）」。
   - 如果用户刚装好且 0 供应商：顶部给出 `Empty` 引导，按钮「前往添加供应商」。
2. **工具搜索与开关 Tab**：
   - 搜索框旁增加筛选控件：`Select`（全部供应商 / 指定某家）、`Toggle`（只看免费工具）、`Toggle`（显示已禁用工具）。
   - 搜索框下方加一句简短提示：「Treg、Monid、o11、ToolRouter 目录目前仅支持英文关键词（如 `reddit`、`weather`、`scrape`）」，并提供 4 个一键填入的示例关键词按钮。
   - **列表默认态**：打开即展示本地已索引供应商（如 Mock、导入的 MCP）的工具列表，不再一片空白；同时展示已配置远程平台的快捷检索入口。
   - **每一行新增**：
     - **启用开关（`Switch`）**：关闭即写入该供应商的 `toolPolicy.denylist`，Agent 通过 MCP 搜索与调用时自动隐藏并阻止。
     - **点击行打开右侧 `Sheet`（工具详情抽屉）**：调用 `describe <toolId> --json`，用人话展示工具说明、计费与价格来源（标明「官方实时 / 本地估算 / 未知」）、输入参数表格（字段名、类型、必填、说明），以及「仅限免费工具」的**试运行**按钮（付费工具禁止在详情页一键试跑，避免误扣费）。
3. **能力比价 Tab**：
   - 修复下拉框截断问题（加宽或分两行显示标题与能力 ID）。
   - **中文化路由解释与原因**：前端根据结构化状态码（`status` + 数值字段）渲染清晰的中文说明，不再直接拼接英文 CLI 指令。
   - **行内快捷修复动作**：
     - 当某候选行状态为 `needs_key` 时，行尾出现按钮「去填 Key」（直接弹出该供应商的 Key 配置对话框）。
     - 当状态为 `paid_not_authorized` 时，行尾出现按钮「开启付费授权」（直接弹出该供应商的付费额度设置）。
     - 当状态为 `over_cap` 或 `over_budget` 时，行尾出现按钮「调整上限」。
     - 弹窗保存后自动重新执行 `route`，用户立刻看到该供应商变为「可调用」且高亮选中。
4. **已禁用规则 Tab（或在工具页右上角抽屉）**：集中展示被用户关闭的工具清单，支持单个恢复或一键恢复全部，也可切换某供应商为「白名单模式（仅允许勾选的工具）」。

#### 线框图：工具与能力页

```text
+-----------------------------------------------------------------------------+
| 工具与能力                                                                  |
| [ 工具浏览与开关 ]  [ 能力比价 ]  [ 已禁用 (2) ]                             |
+-----------------------------------------------------------------------------+
| [ 🔍 搜索工具（英文关键词，如 reddit / weather） ] [ 全部供应商 ▾ ] [仅免费]  |
| 试试：[reddit] [weather] [scrape] [youtube]                                 |
+-----------------------------------------------------------------------------+
| 启用 | 工具                        | 供应商 | 计费 | 单次价格 | 详情         |
|------+-----------------------------+--------+------+----------+--------------|
| [●]  | Reddit Search (Free)        | Monid  | 免费 | 免费     | [查看参数 >] |
|      | sft/free/reddit/search      |        | 官方 |          |              |
|------+-----------------------------+--------+------+----------+--------------|
| [○]  | Reddit Search Posts         | Treg   | 付费 | $0.0019  | [查看参数 >] |
|      | scrapecreators.reddit...    |        | 官方 | (已禁用) |              |
+-----------------------------------------------------------------------------+

能力比价 Tab 快捷修复示例：
| 顺序 | 供应商 / 工具          | 价格    | 状态       | 说明             | 操作       |
|------+------------------------+---------+------------+------------------+------------|
|  -   | Treg / scrapecreators  | $0.0019 | 需要 Key   | 尚未配置 API Key | [填 Key]   |
|  -   | Monid / scrapecreators | $0.0019 | 未授权付费 | 已关闭付费调用   | [开授权]   |
```

---

### 4.4 客户端页（`apps/desktop/src/pages/clients.tsx`）

让「接入客户端」与「导入原有 MCP」在同一个页面内完成。

#### 新增元素与交互

1. **每张客户端卡片（Claude Code / Codex / Pi）**：
   - 新增次按钮 **`导入已有 MCP`**（显示扫描到的可导入服务器数量，如 `导入已有 MCP (3)`）。点击打开 `Dialog`，先以 `--dry-run --json` 列出所有可导入条目（及跳过的条目和原因），用 `Checkbox` 让用户勾选要导入的条目，同时提供一个勾选框「将本次导入的本地 MCP 标记为免费（否则调用将被拦截）」。
   - 优化路径展示：缩短家目录为 `~/`（例如 `~/.claude.json`），悬停 `Tooltip` 显示完整路径，并加一个「复制路径」图标按钮。
   - 检查命令（如 `claude mcp list`）右侧增加「复制命令」图标按钮，复制后弹 Toast 提示。
   - 安装成功后，如果当前还没有任何可用供应商，在卡片内给出轻提示：「已装入 Claude Code，别忘了去「供应商」页添加工具平台并填写 Key」。
   - 保留已有的「一键安装 / 卸载（带确认）」、「恢复备份（选任意历史版本）」和「旧 Agent Switch 条目迁移提示」。

#### 线框图：客户端卡片

```text
+--------------------------------------+  +--------------------------------------+
| [>_] Claude Code            [已安装] |  | [>_] Codex                  [未安装] |
| 写入 ~/.claude.json，修改前自动备份   |  | 写入 ~/.codex/config.toml            |
|                                      |  |                                      |
| 配置文件  ~/.claude.json        [📋] |  | 配置文件  ~/.codex/config.toml  [📋] |
| 检查命令  [claude mcp list]     [📋] |  | 检查命令  [codex mcp list]      [📋] |
| 历史备份  2 份 · 发现 3 个外部 MCP    |  | 历史备份  0 份                       |
|                                      |  |                                      |
| [卸载]  [导入已有 MCP (3)]  [恢复备份]|  | [一键安装]  [导入已有 MCP]  [恢复备份]|
+--------------------------------------+  +--------------------------------------+
```

---

### 4.5 日志与花费页（`apps/desktop/src/pages/logs.tsx`）

聚焦「花了多少钱、钱花在哪、哪次调用出了问题」。

#### 新增元素与交互

1. **移除重复的预算表单**：预算修改统一收口到「设置」页，本页顶部预算卡片右上角放「修改预算」链接按钮（跳转设置页或打开紧凑预算编辑 `Dialog`），避免两处重复表单。
2. **顶部 3 张概览卡片**：
   - 本周期总花费 + 预算进度条 + 剩余额度（带「修改预算」按钮）
   - 调用统计（总次数、成功次数、免费占比、被拦截次数）
   - 各供应商花费排行（用紧凑水平条或小表展示 Top 供应商花费，方便一眼看出哪家花钱最多）
3. **每日调用图表修复**：
   - 增加 `ChartLegend` 图例（成功 / 失败 / 已拦截），补上 Y 轴整数刻度，设置柱体 `maxBarSize={40}`，解决只有 1 天数据时渲染成一整条横条的问题。
   - 支持切换「按调用次数」与「按每日花费（USD）」视图（`ToggleGroup`）。
4. **调用日志表增强**：
   - 表格上方加筛选栏：按状态（全部 / 成功 / 已拦截 / 失败）、按供应商筛选、关键词搜索。
   - 点击任意日志行展开或打开 `Sheet` 查看完整详情：中文原因说明、请求 ID、重试次数、价格来源、耗时；如果是 `blocked` 记录，直接附带一键处理按钮（如「去开启该供应商付费授权」「去提高预算」）。

---

### 4.6 设置页（`apps/desktop/src/pages/settings.tsx`）

补齐路由顺序配置、配置导入导出、数据与安全说明。

#### 新增元素与交互

1. **默认路由策略卡片增强**：
   - 保留 4 种策略单选。
   - 新增 **供应商优先顺序** 列表（使用 `Item` + 上移/下移 `Button`，在「免费优先同价回退」「最低价同价」「手动顺序」时均生效；选中「手动顺序」时特别高亮该区域）。
   - 新增 **单次最大尝试供应商数（`maxAttempts`）** 数字/下拉选择器（1–10，默认 3）。
2. **全局预算卡片**：保留唯一的 `BudgetForm`，增加「清空所有上限」二次确认按钮。
3. **配置备份与导入导出卡片（借鉴 CC Switch v3.5.0）**：
   - **导出配置**：导出 `config.json`（供应商列表、路由策略、预算、工具开关），**明确提示并默认不包含任何 API Key**，防止误发他人。
   - **导入配置**：选择 JSON 文件预览差异后导入，写入前自动备份当前 `config.json`（保留最近 10 份）。
4. **外观与语言**：保留浅色 / 深色 / 跟随系统切换。
5. **诊断与核心连接（默认收进 `Collapsible`「开发者与诊断信息」）**：把现在的 `node`、`cli`、`EVERY_FREE_API_HOME`、`CLAUDE_CONFIG_DIR` 等技术路径折叠起来，普通用户不被满屏路径打扰，需要排错时再展开，并增加「在访达中打开数据目录」按钮。

---

## 5. API Key 存储方案比较与推荐

### 5.1 CC Switch 的实际做法

查阅 `references/cc-switch` 全历史可确认：

- **v1.0.0 – v1.0.7**：使用 `electron-store` 存在本地应用目录 JSON 文件。
- **v1.0.8 – v3.5.x**：改用原生文件读写，直接存于 `~/.cc-switch/config.json`（以及按供应商拆分的 `settings-*.json`）。
- **v3.7+ – v4.x（HEAD）**：迁移至本地 SQLite `~/.cc-switch/cc-switch.db` 的 `providers.settings_config` 列，仍为本机文件明文存储，**未把用户填入的供应商 API Key 存入 macOS 钥匙串**。其 Cargo 依赖中的 keyring/keychain 仅用于兼容读取外部 CLI（如 Codex 自己写入钥匙串的登录凭据）。

### 5.2 Every Free API 的特殊约束

与普通纯桌面应用不同，Every Free API 有两项硬约束：

1. **两个独立进程都要读 Key**：桌面 App 通过内置 CLI 读写配置；用户装入 Claude Code / Codex / Pi 的 MCP 网关（`~/.every-free-api/bin/every-free-api serve`）由客户端以**无头 stdio 子进程**方式静默拉起，没有交互窗口。
2. **当前版本不签名、不公证（ADR-0004 第 4.6 节）**：采用 `ad-hoc` 签名。macOS 钥匙串按应用代码签名（Designated Requirement / CDHash）授予免弹窗访问权限；ad-hoc 签名每次重新构建或升级 App 都会变更哈希。

### 5.3 三种候选方案对比

| 维度 | 方案 A：独立本地文件 `secrets.json`（0600 权限）+ 环境变量引用（现有方案强化） | 方案 B：强制写入 macOS Keychain（`security-framework` / `keyring`） | 方案 C：本地文件加密（主密码派生密钥 AES-GCM） |
|---|---|---|---|
| **安全性** | 文件权限 `0600`（仅当前用户可读）；与 `config.json` 分离（导出配置不带 Key）；加载时自动注册到 `redactString` 脱敏。但同账户下的其他本机恶意进程可读该文件。 | 系统级加密存储，支持 ACL 控制，同账户未授权进程读取会触发系统验证。 | 静态文件密文存储，防直接拷贝文件泄露。 |
| **与未签名 App 兼容性** | **完全兼容**，升级和重打包无弹窗。 | **严重冲突**：ad-hoc 签名每次更新都会改变 CDHash，macOS 会反复弹出「是否允许访问钥匙串」系统密码框。 | 兼容。 |
| **与无头 MCP 网关兼容性** | **完全兼容**，Claude Code / Codex / Pi 启动 `every-free-api serve` 直接可用。 | **高风险**：客户端后台拉起 `every-free-api bin` 副本（独立可执行文件）时，可能触发系统弹窗或因无前台交互而超时失败。 | **差**：每次重启客户端都要输入主密码解锁，破坏「打开即用」。 |
| **跨平台（Windows/Linux）** | 一套实现通吃三端（Linux/macOS 0600，Windows ACL），无额外系统依赖。 | 需分别维护 macOS Keychain、Windows Credential Manager、Linux Secret Service（无头 Linux 常无 D-Bus 守护进程）。 | 一套实现通吃三端。 |
| **用户排错与迁移** | 简单清晰，且支持进阶用户选 `env:VAR_NAME` 不落盘。 | 备份迁移困难，用户重装或换目录易出现孤儿条目。 | 忘记主密码即全部丢失。 |

### 5.4 推荐方案

**当前阶段（未签名、v0.x）采用方案 A（强化版），并按以下 5 条安全规则落地：**

1. **落盘隔离**：继续使用 `~/.every-free-api/secrets.json`（`0600` 权限、原子写入），永不写入 `config.json`、日志库 `every-free-api.db` 或任何客户端配置文件。导出配置默认不导出 `secrets.json`。
2. **保留环境变量选项**：添加/编辑弹窗的「高级设置」里允许用户选「从环境变量读取（如 `TREG_TOKEN`）」，满足不想落盘密钥的高级用户，同时显式提示桌面 App 从 Finder 启动时不会继承终端 shell 的环境变量。
3. **传输不走命令行参数**：桌面端保存 Key 时，Rust 桥接**禁止把 Key 拼进 CLI argv**（防止 `ps` 进程列表和系统审计日志泄漏），必须通过子进程 **stdin** 管道传入（`--key-stdin` / `--secrets-stdin`）。
4. **界面默认遮罩 + 只写提示**：
   - 输入新 Key 时输入框默认 `type="password"`，提供眼睛按钮按需切换明文，关闭自动补全/自动大写/拼写检查。
   - 已保存的 Key **后端永不向前端回传明文**，只返回脱敏尾号（`keyHint`，例如 `••••7f2a`，长度不足 8 位时只返回 `••••`）。用户要修改时直接粘贴新 Key 覆盖，或点「清除 Key」。
5. **远期演进预留**：在 `SecretRef` 中预留 `{ type: "keychain", service, account }` 类型接口。待日后项目购买 Apple Developer 证书并完成正式签名公证后，再作为设置页中的「高级安全选项（将密钥迁入系统钥匙串）」提供，且需先实测 `every-free-api serve` 副本共享 Keychain Access Group 的可行性。

---

## 6. 新增后端接口设计（CLI `--json` 与 Tauri 桥接）

继续遵循 ADR-0004 架构原则：**所有核心逻辑留在 `src/core` 与 `src/cli`，桌面端不重写业务逻辑**，通过 Rust 桥接调用 CLI `--json`。

### 6.1 安全传输升级（Rust 桥接层 `apps/desktop/src-tauri/src/bridge.rs`）

现有 `every_free_api(args: Vec<String>)` 只支持传参数数组。新增一个支持 stdin 输入的 Tauri 命令（或在现有桥接中新增专用命令，避免把密钥放进 `args`）：

| Tauri 命令 | 参数 | 行为与安全约束 |
|---|---|---|
| `every_free_api`（已有） | `args: Vec<String>` | 扩展命令前缀白名单（见 6.2）。不允许传明文密钥。日志只记录前两个命令词与耗时。 |
| `every_free_api_stdin`（新增） | `args: Vec<String>`, `stdin: String` | 仅对允许读 stdin 的子命令白名单放行（`provider add`、`provider set`、`config import`）。通过 `Stdio::piped()` 写入子进程 stdin 后立即关闭写端，Rust 日志永不打印 `stdin` 内容。 |
| `open_data_dir`（新增） | 无 | 调用系统文件管理器打开 `EVERY_FREE_API_HOME`（默认 `~/.every-free-api`），用于设置页排错。 |

### 6.2 新增及补齐的 CLI 命令与 `--json` 契约

下表列出所有需新增或补充 `--json` 的 CLI 命令（所有 JSON 输出统一经 `redact()` 脱敏）：

| CLI 命令 | 关键参数 | 返回 JSON 结构 | 对应界面场景 |
|---|---|---|---|
| `init --json` | `--no-import`、`--mock-only` | `{ created: boolean, configPath: string, addedMock: boolean, imported: ImportItem[], skipped: SkipItem[] }` | 首次引导「添加 Mock 体验」 |
| `provider status --json`（扩展字段） | 无 | 在现有字段上增加：`keySource: "none" \| "store" \| "env"`、`keyEnvName: string \| null`、`keyHint: string \| null`（如 `••••7f2a`）、`toolPolicy: { mode: "all" \| "allowlist" \| "denylist", tools: string[] }`、`indexedToolCount: number`、`docsUrl: string \| null`、`description: string` | 供应商页主列表与编辑表单回填 |
| `provider add <preset> --json` | `--id`、`--name`、`--endpoint`、`--key-stdin`、`--key-env`、`--allow-paid`、`--max-cost-usd`、`--billing`、`--command`、`--arg`、`--url`、`--transport`、`--secrets-stdin`（MCP 的 env/headers JSON） | `{ provider: ProviderStatus }`（复用 `provider status` 单行结构，不含明文 Key） | 添加供应商弹窗提交 |
| `provider set <id> --json`（重点补齐） | 原有 `--billing`、`--allow-paid`、`--no-allow-paid`、`--max-cost-usd`、`--enable`、`--disable`，**新增**：`--name <name>`、`--endpoint <url>`、`--key-stdin`、`--key-env <VAR>`、`--clear-key`、`--secrets-stdin`（更新 MCP env/headers）、`--tool-mode <all\|allowlist\|denylist>`、`--disable-tool <name>`、`--enable-tool <name>`、`--clear-tool-rules` | `{ provider: ProviderStatus }` | 编辑供应商、补填/更换 Key、启停开关、付费额度设置、开关单个工具 |
| `provider remove <id> --json` | 无 | `{ id: string, removed: boolean, secretsDeleted: boolean }` | 删除供应商确认后执行 |
| `provider tools <id> --json`（新增） | `--refresh`（可选，触发 `refreshIndex`） | `{ provider: string, source: "local-index" \| "remote-search-only", total: number, toolPolicy: ToolPolicy, tools: ToolRow[] }`（`ToolRow` 含 `id, name, title, description, billing, priceUsd, priceSource, enabled`） | 供应商抽屉或工具页浏览本地/MCP 工具并勾选开关 |
| `provider test <id> --json`（语义修正） | 无 | 增加结构化状态字段：`status: "ok" \| "warning_no_key" \| "auth_failed" \| "network_error"`、`keyChecked: boolean`、`balanceUsd?: number \| null`、`message: string` | 测试连接区分「目录通但缺 Key」与「完全可用」 |
| `search <query...> --json`（扩展） | `--provider <id>`、`--billing <free\|paid>`、`--include-disabled`、`--limit <n>` | 在每条 `hit` 上增加 `enabled: boolean`、`disabledReason?: string` | 工具搜索页筛选与直接启停工具 |
| `describe <toolId> --json`（新增 `--json`） | 无 | `{ id, provider, name, title, description, billing, billingSource, priceUsd, priceSource, priceModel, inputSchema, enabled, unavailable }` | 点击工具行在抽屉查看参数与说明 |
| `import <client> --json`（新增 `--json`） | `--dry-run`、`--only <name>`（可重复，按勾选导入）、`--mark-free`（可选，将本次导入条目设为免费） | `{ client: ClientId, dryRun: boolean, file: string, imported: ImportItem[], skipped: SkipItem[] }` | 客户端页与首次引导的「导入已有 MCP」弹窗 |
| `strategy --json`（已有，补前端调用） | `[name]`、`--order <ids>`、`--max-attempts <n>` | 现有结构不变 | 设置页调整供应商顺序与最大尝试数 |
| `logs summary --json`（新增） | `--window <day\|month\|all>` | `{ window, totalCalls, okCalls, errorCalls, blockedCalls, freeCalls, paidCalls, totalCostUsd, byProvider: Array<{ provider, calls, costUsd }>, byDay: Array<{ day, ok, error, blocked, costUsd }> }` | 日志与花费页概览卡片与供应商花费占比 |
| `config export --json` / `config import --stdin --json`（新增） | 导出不含 `secrets.json`；导入支持 `--dry-run` | 导出返回完整脱敏 `AppConfig`；导入返回 `{ changed: boolean, backup: string \| null, providersCount: number }` | 设置页配置备份与迁移 |

### 6.3 核心层小改范围说明

为了支撑上述接口，`src/core` 只需做三处小且向后兼容的扩展（仍严格满足 `architecture.test.ts` 不引用上层模块的要求）：

1. `ProviderConfig` 新增可选字段 `toolPolicy?: { mode: "all" | "allowlist" | "denylist"; tools: string[] }`。
2. `policy.ts` 新增决策码 `disabled_by_user`，在 `decide()` 和 `assessCandidate()` 入口检查 `toolPolicy`；`Router.search()` 在 MCP 模式下过滤掉被用户禁用的工具，桌面端带 `includeDisabled: true` 时保留并标记 `enabled: false`。
3. `config.ts` 新增 `getSecretHint(ref)`（只返回脱敏尾号，且同步注册原值到 `redact`），供 `provider status` 安全展示。

---

## 7. 开源组件使用清单（零手写基础组件）

严格遵守 Ezra 的规则：**全部基础组件来自官方开源库（shadcn/ui `radix-nova` 与 Magic UI），一律通过官方 CLI 添加到 `src/components/ui`，不修改组件内部源码，只写页面编排与表单数据接线。**

### 7.1 需通过 shadcn CLI 新增安装的组件

在 `apps/desktop` 目录下执行一条官方命令即可补齐：

```bash
npx shadcn@4.24.1 add checkbox collapsible popover
```

其余 33 个基础组件（`dialog`、`sheet`、`switch`、`select`、`radio-group`、`input`、`input-group`、`field`、`table`、`tabs`、`dropdown-menu`、`alert-dialog`、`alert`、`badge`、`button`、`card`、`empty`、`progress`、`scroll-area`、`tooltip`、`chart`、`command`、`sonner`、`spinner`、`toggle-group` 等）和 3 个 Magic UI 动效组件（`number-ticker`、`border-beam`、`blur-fade`）均已安装，直接复用。

### 7.2 逐页组件映射表

| 页面 / 模块 | 使用的开源组件（全部来自 `src/components/ui` 或 `lucide-react` / `sonner`） |
|---|---|
| **首次引导卡片** | `Card`、`Progress`、`Item`、`Badge`、`Button`、`Separator`、`BlurFade`（Magic UI） |
| **供应商页主列表** | `Card`、`NumberTicker`（Magic UI）、`Table`、`Switch`、`Badge`、`Button`、`DropdownMenu`、`Tooltip`、`Empty`、`AlertDialog`（删除确认）、`Spinner`、`toast`（sonner） |
| **添加 / 编辑供应商弹窗** | `Dialog`、`ToggleGroup`（预设快选，带选中态）、`Alert`（预设提示）、`Field` / `FieldGroup` / `FieldLabel` / `FieldDescription`、`Input`、`InputGroup` / `InputGroupInput` / `InputGroupAddon` / `InputGroupButton`（API Key 遮罩输入 + 眼睛按钮，以及 `$` 前缀单次上限输入）、`Switch`（允许付费开关）、`RadioGroup`（本地保存 vs 环境变量 / 计费方式）、`Collapsible`（收起高级设置）、`ScrollArea`、`Button`、`Spinner` |
| **工具与能力页** | `Tabs`、`InputGroup`（搜索框）、`Select`（能力与供应商筛选）、`Toggle`（仅免费 / 显示禁用）、`Table`、`Switch`（工具级开关）、`Badge`、`Button`、`BorderBeam`（Magic UI，高亮路由选中项）、`Sheet`（右侧工具参数详情抽屉）、`Collapsible`（展开原始 JSON Schema）、`Empty` |
| **客户端页 + 导入弹窗** | `Card`、`Badge`、`Button`、`Tooltip`（完整路径提示）、`Kbd`、`Alert`、`AlertDialog`（安装/卸载确认）、`Dialog`（恢复备份 & 导入已有 MCP）、`Checkbox`（勾选要导入的 MCP）、`RadioGroup`、`ScrollArea` |
| **日志与花费页** | `Card`、`NumberTicker`、`Progress`、`ChartContainer` / `ChartTooltip` / `ChartLegend`（recharts + shadcn chart）、`ToggleGroup`（次数/花费切换）、`Select` + `InputGroup`（日志筛选）、`Table`、`Badge`、`Sheet`（日志详情抽屉）、`Popover` |
| **设置页** | `Card`、`RadioGroup`、`Field`、`Item` + `Button`（供应商顺序上移/下移）、`Select`（最大尝试数）、`InputGroup`（预算表单）、`ToggleGroup`（外观切换）、`Collapsible`（折叠核心连接诊断信息）、`AlertDialog`（清空预算 / 导入覆盖确认） |

---

## 8. 分阶段实施与验收计划

参照 CC Switch「先跑通核心主路径，再逐层补强」的节奏，分 4 个独立可验收的阶段推进。

### 阶段 1：补齐后端写接口与安全传参（核心 + CLI + Rust 桥接）

- **交付物**：
  1. `src/core`：`ProviderConfig.toolPolicy`、`policy.ts` 的 `disabled_by_user` 检查、`config.ts` 的 `getSecretHint`。
  2. `src/cli/main.ts`：补齐 `provider add/set/remove/tools --json`、`provider set` 的 Key 编辑参数（`--key-stdin`、`--key-env`、`--clear-key`）、修正 `missingKey` 错误提示文案、`describe --json`、`import --json`（支持 `--only`、`--mark-free`）、`init --json`、`logs summary --json`、`config export/import`。
  3. `src/adapters/*.ts`：修正 `testConnection()` 返回结构化 `status`（区分 `warning_no_key` 与 `ok`）。
  4. `apps/desktop/src-tauri/src/bridge.rs`：扩展命令白名单、新增 `every_free_api_stdin` 和 `open_data_dir`。
- **验收标准**：
  - `npm test` 全部通过，新增单元测试覆盖 `toolPolicy` 拦截、`provider set --key-stdin` 更换与清除 Key、`secrets.json` 脱敏尾号、`missingKey` 提示正确。
  - `cargo test --lib` 覆盖新白名单与 `stdin` 传参，确认非法命令仍被拦截且日志不含密钥。
  - 在临时目录执行 `ps` 检查或集成测试确认密钥未出现在命令行参数和日志输出中。

### 阶段 2：桌面端核心流程（供应商管理 + Key 填写 + 首次引导）

- **交付物**：
  1. 用 `npx shadcn@4.24.1 add checkbox collapsible popover` 添加缺失组件，更新 `CREDITS.md`。
  2. 重做「供应商」页：首次使用 3 步引导卡、新空状态、`+ 添加供应商` / `编辑供应商` 弹窗（预设快选 + 遮罩 Key 输入 + 去获取 Key 外链 + 付费授权开关与单次上限）、行内启用 `Switch`、删除确认、余额与连接测试状态区分。
  3. 客户端页新增「导入已有 MCP」弹窗、路径缩短与复制命令按钮。
- **验收标准**：
  - 全新空目录启动 App，**全程不打开终端**，在 3 分钟内走通：添加 Treg/Monid/o11/ToolRouter → 填测试 Key（默认遮罩、可切明文）→ 开启单次上限 → 测连接看到准确状态 → 一键安装到临时 Claude Code 目录。
  - 界面任何位置不暴露明文已保存 Key，只显示尾号提示。
  - `apps/desktop` 的 Vitest 组件测试、ESLint、`tsc -b` 全部通过。

### 阶段 3：工具选择与比价联动（工具开关 + 详情抽屉 + 快捷修复）

- **交付物**：
  1. 「工具与能力」页支持工具级 `Switch` 开关、供应商/免费过滤、英文关键词提示、点击查看参数 `Sheet` 抽屉、免费工具试跑。
  2. 能力比价页中文化所有状态与解释，去除英文 CLI 提示；行尾增加「填 Key」「开授权」「调上限」快捷弹窗并即时刷新比价结果。
- **验收标准**：
  - 关闭某工具后，MCP `search_tools` 不再返回该工具，直接 `call_tool` 返回 `disabled_by_user` 拦截日志。
  - 比价表里点击缺 Key 行的「填 Key」保存后，无需切页即可看到状态变为可调用或未授权付费。

### 阶段 4：花费洞察、路由顺序与配置迁移

- **交付物**：
  1. 「设置」页补齐供应商优先顺序调整、`maxAttempts` 设置、配置导出（不含密钥）/ 导入（带备份）、收起核心连接诊断区并提供「打开数据目录」。
  2. 「日志与花费」页移除重复预算表单、修复单日柱状图、增加供应商花费分布、日志筛选和点击看中文详情与一键修复。
  3. 重拍 `docs/screenshots/` 全套演示截图并更新中英文 README。
- **验收标准**：
  - 在设置页调整供应商顺序后，`route` 顺序与设置一致。
  - 导出配置的 JSON 文件经检查不含任何密钥字符串；导入时自动在 `~/.every-free-api/backups/` 生成备份。
  - `npm run app` 打包的独立 `.app` 在隔离环境验证通过。

---

## 9. 需要 Ezra 决定的问题

以下 6 项涉及安全策略、产品边界和实现取舍，需确认后再启动代码开发。

### 问题 1：API Key 存储方式（当前未签名阶段）

- **选项 A（推荐）**：继续使用独立的 `~/.every-free-api/secrets.json`（权限 `0600`，与 `config.json` 分离），同时支持高级选项「从环境变量读取」。界面通过 stdin 传 Key、回显只显示脱敏尾号。等未来购买证书正式签名公证后再评估可选的 macOS Keychain 迁移。
- **选项 B**：现在立即接入 macOS Keychain。
- **取舍说明**：在当前 ad-hoc 未签名状态下，选项 B 会导致每次更新 App 或由 Claude Code 后台拉起 `every-free-api serve` 副本时触发系统钥匙串弹窗甚至无头模式失败；CC Switch 从 v1 到 v4 也都采用本地文件存储供应商 Key。

### 问题 2：已保存的 API Key 是否允许在界面中点击「眼睛」回看明文？

- **选项 A（推荐）**：**只写不回显**。输入新 Key 时可点眼睛检查拼写；保存后后端永不向前端返回完整 Key，只显示 `已保存（••••7f2a）`，需要更换时直接粘贴新 Key 覆盖。
- **选项 B**：允许用户点击眼睛向后端请求完整明文并展示（类似 CC Switch）。
- **取舍说明**：选项 A 避免密钥进入 WebView 内存，降低截屏或录屏误泄风险，且用户随时可在供应商控制台重新查看或轮换 Key；选项 B 便于复制本机已填过的 Key 到别处。

### 问题 3：桌面端是否允许在「工具详情」里一键试运行工具？

- **选项 A（推荐）**：**仅允许试运行明确标记为 `free` 的工具**（例如 Mock、Monid `sft/free/*`、ToolRouter 免费技能、用户标记免费的 MCP）；付费工具和计费未知工具在界面上禁用试跑按钮。
- **选项 B**：界面保持 100% 只读，完全不开放工具试运行（全部交由 Agent 调用）。
- **选项 C**：允许试运行已授权的付费工具（弹出明确金额确认框）。
- **取舍说明**：选项 A 能让新用户在添加完供应商后立刻验证「真能调通」，又守住「桌面端不产生意外扣费」的底线。

### 问题 4：工具选择（开关工具）第一版的控制粒度

- **选项 A（推荐）**：供应商级启用/停用 + **单个工具黑名单/白名单**（列表型供应商如 MCP/Mock 直接勾选全部工具；大规模远程目录如 Treg/Monid/o11 在搜索结果里随搜随关，并在「已禁用」页集中管理）。
- **选项 B**：第一版只做供应商级启停 + 4 个标准能力级启停，不做单个工具开关。
- **选项 C**：直接做完整规则引擎（含正则/前缀通配符、按客户端分不同工具集）。
- **取舍说明**：选项 A 直接满足「选择要用哪些工具」且核心层改动小（只增一个 `toolPolicy` 字段）；选项 C 偏重，建议放到后续版本。

### 问题 5：Treg 余额查询与 Key 校验是否并入阶段 1？

- **选项 A（推荐）**：并入阶段 1。利用 `PROJECT_STATUS.md` 已记录的 Treg `GET /orgs/<id>/balance`（或轻量免费鉴权接口）补上 Treg 的余额查询和真 Key 校验，让四大预设平台在界面里的体验一致。
- **选项 B**：先不动 Treg 适配器，界面上 Treg 余额列继续显示「暂不支持」。
- **取舍说明**：当前 Treg 是四大平台里唯一不支持查余额且 `testConnection` 无法校验 Token 有效性的平台；用户填错 Treg Token 时目前无法在界面里发现。

### 问题 6：阶段 2 界面完成后，是否同步把 `init` 默认添加的 Mock 改为「按需添加」？

- **选项 A（推荐）**：桌面端首次打开默认不自动塞入 Mock 供应商，而是展示「快速开始」引导（优先引导添加 Treg/Monid/o11/ToolRouter 或导入已有 MCP，把「添加 Mock 体验」作为空状态里的次要按钮）；CLI 的 `every-free-api init` 保持原行为不变以兼容现有测试。
- **选项 B**：桌面端首次打开自动执行 `init` 并塞入 Mock 供应商。
- **取舍说明**：普通人打开一个 API 工具管理软件，第一眼看到 `Mock` 和 `Mock (paid allowed)` 容易困惑以为是坏数据或开发版；把 Mock 收为可选体验按钮更符合真实产品观感。

---

## 附录：走查口径与参考资料

- 走查日期：2026-12-10，仓库 `~/agent-switch`（本地 `main` 分支，CLI v0.1.0，桌面端 `apps/desktop` 生产构建）。
- 走查环境：隔离临时目录 `/tmp/efa-ux-*`，未访问本机 `~/.every-free-api`、`~/.agent-switch`、`~/.claude.json`、`~/.codex`、`~/.pi` 及任何已有密钥，未产生付费调用。
- 参考源码：`references/cc-switch`（只读克隆，HEAD `4dc4bdc63`），查阅范围涵盖 `v1.0.0`（`e0a9c1ab4`）至 `v3.5.0` 标签及当前 `src/components/providers/`、`SECURITY.md`。
- 项目既有文档：`AGENTS.md`、`docs/PROJECT_BRIEF.md`、`PROJECT_STATUS.md`、`README.zh-CN.md`、`docs/adr/0004-desktop-app.md`、`docs/adr/0005-rename-every-free-api.md`、`docs/research/cc-switch-history.md`。
