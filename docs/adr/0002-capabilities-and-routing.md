# ADR-0002：标准能力与跨供应商比价路由

> 改名说明：项目已于 2026-12-10 改名为 **Every Free API**（命令 `every-free-api` / `efapi`，数据目录 `~/.every-free-api`，环境变量 `EVERY_FREE_API_HOME`，MCP 服务名 `every-free-api`）。本文是改名前的记录，正文中的 Agent Switch、`agent-switch`、`~/.agent-switch`、`AGENT_SWITCH_HOME` 等保持原样。新旧名称对照和迁移方式见 [ADR-0005](0005-rename-every-free-api.md)。

- 状态：已采纳
- 日期：2026-12-09
- 决策范围：v0.2（标准能力注册表、四种路由策略、预算、幂等、故障转移）
- 背景决定：Ezra 决定暂不注册任何供应商账号，先把跨供应商比价路由做出来

## 背景

v0.1 只能按 `<provider>/<tool>` 调用某一家的某个工具。同一个上游接口（例如 ScrapeCreators 的 Reddit 搜索）同时挂在 Treg、o11、Monid 三家，价格和计价来源各不相同，Agent 不知道该用哪家，也不知道两家的工具是不是真的一样。

要解决三件事：

1. 定义“同一个能力”。只有参数和返回都确认一致的工具才算同一能力，长得像的不算。
2. 在这些等价工具之间按确定规则选择，不让模型来选。
3. 选择过程不能多花钱：有总预算和单次上限，同一请求不重复扣费，有副作用的工具不自动换家重试。

## 调研

### 等价判定的依据

所有判断都来自免费、无需 Key 的公开目录，2026-12-09 抓取：

| 来源 | 端点 | 能拿到什么 |
|---|---|---|
| Treg | `GET https://treg.to/catalog/endpoints/<id>` | 上游方法和路径、参数契约、示例返回、价格（`cost.usd`、`source`、`confidence`） |
| o11 | `GET https://go.o11.ai/v1/tool-reference/index.json` 和 `<sha>.json` | 上游 `baseUrl` + `path`、参数 JSON Schema、`execution.effect/availability`、`capturedPrice` |
| Monid | `GET https://api.monid.ai/public/v1/providers/<p>/endpoints/<e>` | 价格、方法、文字摘要（列出参数和返回字段），不公开参数 Schema |
| ScrapeCreators | `https://docs.scrapecreators.com/openapi.json` | 上游参数与返回示例，用来核对 Treg/o11 两边的契约 |

判定规则：

1. **同一上游端点。** 两家目录指向同一上游的同一路径（例如都是 `api.scrapecreators.com/v1/reddit/search`）。路径不同的不算，即使同一家上游（crawl4ai 在 Treg 是 `/tools/search`，在 o11 是 `/search`）。
2. **标准输入用到的参数，两边名字、类型、取值完全一样。** 标准输入不用的可选参数可以一边多一边少（例如 o11 多一个上游自带的 `original_audio`）。若一边多出的是聚合商自己的后处理参数（anyapi 在 Treg 上的 `fields/max_items/summary/jq`），说明返回被包装过，默认返回形状无法确认一致，排除。
3. **返回能映射到标准输出。** 至少有一份示例返回（Treg `example_response` 或上游 OpenAPI 示例）能按映射规则得到标准输出。o11 目录的 `response.schemaStatus` 都是 `not_captured`，所以 o11 一侧的返回依据是“同一上游端点 + o11 文档说明原样转发”，在注册表里如实标注。
4. **至少两家平台收录。** 一个实现必须有至少两家平台（Treg、o11、Monid 等）指向同一上游路径才算进标准能力。只有一家收录的实现（如 Treg 上的 crawl4ai `/tools/search`、`/tools/scrape`）即使契约和示例齐全，也移到 `registry/excluded.json`，标 `"rule": "single-platform"`，等第二家平台收录同一路径后再加回。（2026-12-09 Ezra 决定，见文末。）

### 幂等与重试语义（各家原生机制）

| 供应商 | 幂等字段 | 重放行为 | 来源 |
|---|---|---|---|
| Treg | 请求头 `Idempotency-Key` | 返回已存结果，`X-Treg-Cost-Micro: 0` | `https://treg.to/llms.txt` |
| o11 | 请求体 `idempotencyKey`（1–200 字符） | 同 key 返回同一 receipt；挂起状态用 `get_invocation` 跟进，不能重发 | `https://docs.o11.ai/llms-full.txt` |
| Monid | 请求头 `idempotency-key`（`/v1/run`） | 同 key 不重复执行 | `https://monid.ai/docs/llms.txt` |

o11 的 receipt 有 `unknown` 状态，文档要求“保留 call ID，让钱包运营方对账”，不能自己重试。Treg 返回 451 时不得换供应商重试。

## 决策

### 1. 标准能力以数据文件形式存放

- 位置：`registry/capabilities/<id>.json`，格式由 `registry/schema/capability.schema.json` 约束；排除清单 `registry/excluded.json`。纯 JSON，不引入 YAML 依赖，社区可直接提 PR。
- 每个能力包含：`id`、输入/输出 JSON Schema、`sideEffect`（有无副作用）、`safeRetry`（可否安全重试）、`cacheable`（可否缓存），以及若干 `implementations`。
- 每个实现对应一个上游端点，写明参数映射 `params`（标准名 → 上游名）、固定参数 `fixed`、标准输入里该实现不支持而由本地处理的字段 `drop`、输出映射 `output`，以及各聚合商上的工具名和证据 `providers.<kind>`。
- 输出映射语法只有三种：点路径字符串（`"results.0.title"`）、`{"from": 路径, "each": {...}}`（数组逐项映射）、`{"const": 值}`。不做表达式，避免变成脚本。
- 首批 4 个能力：`web.search`、`reddit.search`、`youtube.get_transcript`、`web.scrape`。

### 2. 四种路由策略，全部确定性，不用 LLM

候选 = 能力的每个实现 × 已启用且类型匹配的供应商。每个候选先拿价格（适配器的 `describeTool`，价格来源沿用 `official-live / local-estimate / manual / unknown`），再判定状态：

| 状态 | 含义 | 能否自动调用 |
|---|---|---|
| `callable` 可调用 | 有 Key、策略允许、价格已知且在上限内 | 是 |
| `needs_key` 需要 Key | 供应商没配 Key | 否，但照常出现在比价里 |
| `price_unknown` 价格未知 | 付费且价格未知 | 否 |
| `paid_not_authorized` 未授权付费 | 付费，但该供应商没开 `--allow-paid` | 否 |
| `over_cap` / `over_budget` | 超过单次上限 / 超过总预算 | 否 |
| `unavailable` 不可用 | 目录说暂不能执行（如 o11 `requires_adapter`）或查不到 | 否 |
| `single_platform` 单平台实现 | 该实现只有一家平台收录（本地覆盖的注册表文件也会被校验拒绝，这里是兜底） | 否，只出现在比价里 |
| `excluded_by_strategy` | 被当前策略排除（如 Free Only 下的付费工具） | 否 |

排序规则：

- **Free Only**：只保留免费候选。
- **Free First**：免费候选在前；没有可调用的免费候选时，付费候选按价格从低到高回退，排序与 Lowest Cost 相同。价格未知的付费候选标 `price_unknown`，不参加自动付费路由。
- **Lowest Cost**：所有价格已知的候选按价格从低到高。
- **Manual**：只用用户给出的供应商顺序（调用参数 `providers` 或 `routing.providerOrder`），不在列表里的排除。

同价时依次比较：供应商偏好顺序（`routing.providerOrder`，未列出的按配置文件顺序）→ 价格来源可信度（official-live > manual > local-estimate）→ 工具 ID 字典序。相同输入永远得到相同顺序。

能力层面：如果一个能力的所有实现都不满足“至少两家平台”，能力定义保留（`implementations` 可以为空），但标为当前不可路由：`compare` / `search_tools` 返回 `routable: false` 和原因，`call` 直接拒绝，不发出任何请求。

### 3. 预算与扣费安全

- `budget.maxPerCallUsd`：全局单次上限，与供应商自己的 `maxCostPerCallUsd` 取较小值。
- `budget.maxTotalUsd` + `budget.window`（`day` / `month` / `all`）：总预算。已花费 = 调用日志里窗口内的 `cost_usd` 之和；已花费 + 本次标价 > 总预算即阻止。原生 `call_tool` 也走同一检查。
- 每次调用带请求 ID（调用方给 `request_id`，否则自动生成），记录在 `requests` 表：
  - 同一请求 ID 已完成：直接返回存下的结果，不再调用（`replayed: true`）。
  - 同一请求 ID 参数不同：拒绝。
  - 同一请求 ID 仍为 `running`（例如上次进程中断）：拒绝，提示用新 ID 或先去供应商对账，避免重复扣费。
- 每次真正发给供应商的尝试都带幂等键 `as-<request_id>-<n>`，由适配器按各家原生字段转发（见上表）。

### 4. 故障转移

- 只读且 `safeRetry: true` 的能力：调用失败后按排序换下一个候选，最多 `routing.maxAttempts`（默认 3）次，每次切换都写进调用日志（`failover: ...`）并出现在返回的 `attempts` 里。
- 有副作用（`sideEffect: true`）的能力：一旦请求已经发出，失败时执行状态未知，**不自动换家**，返回错误和供应商 call ID 供对账。
- 发出前就被拦下的候选（策略、预算、参数校验）直接跳过，不算故障转移。
- 供应商明确说不要换家（Treg 451）时停止。

### 5. 网关与 CLI

- `search_tools` 在原有结果外增加 `capabilities`：命中的标准能力和每家的比价表。
- `describe_tool` 接受能力 ID，返回标准输入 Schema 和比价表。
- `call_tool` 新增 `capability`、`strategy`、`providers`、`request_id`；返回里写明选中的供应商、工具和原因。原生 `tool_id` 调用保持不变。
- CLI：`capabilities`、`compare <能力>`、`route <能力>`（只看路由计划，不调用）、`call <能力> --strategy`、`strategy`（查看/设置默认策略与供应商顺序）、`budget`（查看/设置预算）。

### 6. 代码位置

- `src/core/capabilities.ts`：注册表加载、校验、参数与输出映射（纯函数）。
- `src/core/routing.ts`：候选状态判定和四种策略的排序（纯函数）。
- `src/core/router.ts`：比价、调用、预算、幂等、故障转移的编排。
- 适配器只新增三件事：`hasCredentials()`、转发 `CallOptions.idempotencyKey`、把失败归类为 `not_sent`、`failed` 或 `unknown`（Treg 451 另标 `noFailover`）。`core` 仍不依赖适配器。
- 映射后的结果会按能力的输出 Schema 再校验一次。不符合时说明供应商改了返回格式，此时原样返回供应商结果，标 `mapped: false` 并写日志，不返回一份字段全空的标准结果。

## 不做的事

- 不跨上游合并结果，不做质量评分，不用模型挑供应商。
- 不缓存结果（`cacheable` 先作为数据字段保留，供后续本地缓存使用）。
- 不估算 `varies` 价格的上界之外的成本：标价就是判断依据，实际扣费以供应商回报为准。

## 后果

- 社区能通过 PR 增加能力或实现，CI 里的注册表测试会检查 Schema、映射完整性和证据字段。
- 没配 Key 也能看到完整比价，Agent 和用户能看出差价和“需要 Key”的原因。
- 现在没有任何账号，o11 和 Monid 包装后的返回体（`rec.result`、`run.output`）是否就是上游原样返回，没有经过真实调用验证。注册表支持按供应商写 `outputRoot`，验证后再填。

## 已决定（Ezra，2026-12-09）

1. **默认策略保持 Free First。**
2. **Free First 的付费回退按价格从低到高**，与 Lowest Cost 排序相同；价格相同时再看供应商偏好顺序。价格未知的付费工具仍不参加自动付费路由。
3. **只在一家平台收录的实现不算进标准能力，至少两家平台都提供才行。** 实现层面由注册表 Schema（`providers` 至少 2 项）和路由状态 `single_platform` 双重把关；能力层面没有合格实现时保留定义、标为不可路由。

按此调整后的影响：

- `web.search` 移除 Treg 独有的 `crawl4ai-tools`（Treg $0.00015，原本是最便宜的一项），剩 perplexity、perplexity-fast、branddev，都在 Treg 和 o11 两家。
- `web.scrape` 移除 Treg 独有的 `crawl4ai-tools`，剩 branddev、scrapegraphai、olostep，都在 Treg 和 o11 两家。
- `reddit.search`、`youtube.get_transcript` 不受影响（ScrapeCreators 在 Treg、o11、Monid 三家）。
- 目前没有能力因此变成只剩一家平台或没有实现，四个能力都可路由。
