import type { Billing, Strategy } from "./api"

export const STRATEGY_INFO: Record<Strategy, { label: string; description: string }> = {
  "free-only": { label: "只用免费", description: "只调用免费工具，付费工具一律跳过。" },
  "free-first": { label: "免费优先", description: "先用免费工具，没有可用的免费工具时再按授权使用付费工具。默认策略。" },
  "lowest-cost": { label: "最低价", description: "在已知价格且已授权的工具里选最便宜的。" },
  manual: { label: "手动顺序", description: "按设置里的供应商顺序依次尝试。" },
}

export const BILLING_INFO: Record<Billing, { label: string; variant: "secondary" | "outline" | "destructive" }> = {
  free: { label: "免费", variant: "secondary" },
  paid: { label: "付费", variant: "outline" },
  unknown: { label: "计费未知", variant: "destructive" },
}

export const STATUS_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  callable: "default",
  disabled_by_user: "outline",
  needs_key: "destructive",
  unavailable: "destructive",
  single_platform: "outline",
  excluded_by_strategy: "outline",
  billing_unknown: "destructive",
  price_unknown: "destructive",
  paid_not_authorized: "secondary",
  over_cap: "secondary",
  over_budget: "secondary",
}

export const WINDOW_LABEL = { day: "每天", month: "每月", all: "累计" } as const

/** Connection test result as the provider list shows it (phase-1 `TestResult.status`). */
export const TEST_STATUS_INFO: Record<
  "ok" | "warning_no_key" | "auth_failed" | "network_error",
  { label: string; variant: "default" | "secondary" | "outline" | "destructive" }
> = {
  ok: { label: "连接正常", variant: "default" },
  warning_no_key: { label: "可连接·缺 Key", variant: "secondary" },
  auth_failed: { label: "Key 无效", variant: "destructive" },
  network_error: { label: "连不上", variant: "destructive" },
}

/** Preset pills on the add page: the four platforms, then 其他 (any MCP address). */
export const PRESET_PILLS: string[] = ["treg", "monid", "o11", "toolrouter", "mcp"]

/** Low-key presets under 「更多预设 / 测试」: the platforms' official MCP endpoints and the offline Mock. */
export const MORE_PRESETS: string[] = ["o11-mcp", "toolrouter-mcp", "mock"]

/** Short pill text where it differs from the preset label. */
export const PILL_LABEL: Record<string, string> = { mcp: "其他" }

/** Chinese one-liners for the presets (the CLI's own descriptions are English). */
export const PRESET_INFO: Record<string, { label: string; description: string }> = {
  treg: { label: "Treg", description: "工具网关，一个 Token 用上千个付费数据接口，可查余额。" },
  monid: { label: "Monid", description: "4,400+ 数据接口，按接口标价，含免费 sft 工具；不填 Key 也能搜索，可查余额。" },
  o11: { label: "o11", description: "8,000+ 工具，从带额度的卡里扣费；搜索使用公开目录，可查余额。" },
  toolrouter: { label: "ToolRouter", description: "430 个工具、1,800+ 技能。免费技能可用，付费技能没有公开单价，会被自动拦截。" },
  mcp: { label: "其他供应商", description: "任何支持 MCP 的工具平台：填地址和 API Key。" },
  "o11-mcp": { label: "o11 官方 MCP", description: "o11 官方远程 MCP，只开放只读工具和 call；余额走 HTTP 接口。" },
  "toolrouter-mcp": { label: "ToolRouter 官方 MCP", description: "ToolRouter 官方 MCP，只开放 discover、use_tool 等；余额走 REST 接口。" },
  mock: { label: "Mock（离线测试）", description: "离线假数据，含免费和付费的假工具，不联网、不花钱。" },
}

export const QUICK_CAPS_USD = [0.01, 0.05, 0.1, 0.5]

/** "default" on a plain MCP server means the price is unknown (MCP publishes no prices); platforms price per tool. */
export function effectiveBilling(p: { kind: string; billing: string }): string {
  return p.billing === "default" && p.kind === "mcp" ? "unknown" : p.billing
}

/** Where a price came from (design 0001 §4.3: 官方实时 / 本地估算 / 未知). */
export const PRICE_SOURCE_LABEL: Record<string, string> = {
  "official-live": "官方实时",
  "local-estimate": "本地估算",
  manual: "手动标注",
  unknown: "未知",
}

/** The keywords tool catalogs understand; their search is English-only. */
export const EXAMPLE_KEYWORDS = ["reddit", "weather", "scrape", "youtube"]

/** Fix offered at the end of a comparison row. */
export type RouteFix = "key" | "paid" | "cap"

/** Chinese label, fix and one-line explanation per candidate status. The CLI's `reason` is English and never shown. */
export const CANDIDATE_STATUS: Record<string, { label: string; fix?: RouteFix }> = {
  callable: { label: "可调用" },
  needs_key: { label: "缺 Key", fix: "key" },
  disabled_by_user: { label: "已关闭" },
  unavailable: { label: "不可用" },
  single_platform: { label: "仅一个平台" },
  excluded_by_strategy: { label: "策略排除" },
  billing_unknown: { label: "计费未知" },
  price_unknown: { label: "价格未知" },
  paid_not_authorized: { label: "未开付费", fix: "paid" },
  over_cap: { label: "超单次上限", fix: "cap" },
  over_budget: { label: "超总预算", fix: "cap" },
}

/** The row-end fix for a candidate, if one would help. Allowing paid calls does not help a tool without a price. */
export function candidateFix(c: Pick<CandidateLike, "status" | "priceUsd">): RouteFix | undefined {
  const fix = CANDIDATE_STATUS[c.status]?.fix
  return fix === "paid" && c.priceUsd == null ? undefined : fix
}

export const FIX_LABEL: Record<RouteFix, string> = { key: "去填 Key", paid: "开启付费授权", cap: "调整上限" }

type CandidateLike = { provider: string; status: string; billing: string; priceUsd: number | null; rank?: number }
type RouteLike = {
  strategy: Strategy
  routable: boolean
  chosen: string | null
  order: string[]
  candidates: Array<CandidateLike & { toolId: string }>
  budget: { remainingUsd: number | null }
}

const money = (v: number | null | undefined) => (v == null ? "未知" : `$${Number(v.toFixed(6))}`)

/** Why a candidate has its status, in plain Chinese. */
export function candidateReason(c: CandidateLike, r: Pick<RouteLike, "strategy" | "budget">): string {
  switch (c.status) {
    case "callable":
      return c.rank ? `按当前策略第 ${c.rank} 个尝试。` : "可以调用。"
    case "needs_key":
      return `还没填 ${c.provider} 的 Key，只参与比价，不会被调用。`
    case "disabled_by_user":
      return "你在工具列表里关掉了这个工具，Agent 搜不到也调不了。"
    case "unavailable":
      return "供应商目录里找不到这个工具，或它暂时不可用。"
    case "single_platform":
      return "只有一个平台提供这个实现，不参与自动路由。"
    case "excluded_by_strategy":
      return r.strategy === "free-only" ? "「只用免费」策略不使用付费工具。" : "不在「手动顺序」列出的供应商里。"
    case "billing_unknown":
      return "不知道是否收费，为避免意外扣费，不会调用。"
    case "price_unknown":
      return "付费工具，但没有公开单价，不会自动调用。"
    case "paid_not_authorized":
      return c.priceUsd == null
        ? `付费工具，${c.provider} 还没开启付费调用；它也没有公开单价，开启后仍不会自动调用。`
        : `付费工具（单价 ${money(c.priceUsd)}），${c.provider} 还没开启付费调用。`
    case "over_cap":
      return `单价 ${money(c.priceUsd)} 高于单次调用上限。`
    case "over_budget":
      return `单价 ${money(c.priceUsd)} 超过剩余总预算 ${money(r.budget.remainingUsd)}。`
    default:
      return ""
  }
}

/** One sentence on the route result, in plain Chinese (replaces the CLI's English explanation). */
export function routeSummary(r: RouteLike): string {
  if (!r.routable) return "这个能力目前只有一个平台提供，暂不参与自动路由，只能直接调用具体工具。"
  const chosen = r.candidates.find((c) => c.toolId === r.chosen)
  const total = r.candidates.length
  if (chosen) {
    const why: Record<Strategy, string> = {
      "free-only": "按供应商偏好顺序选第一个免费工具",
      "free-first": chosen.billing === "free" ? "有可用的免费工具，优先使用" : "没有可调用的免费工具，选最便宜的已授权付费工具",
      "lowest-cost": "在已授权的候选里选标价最低的",
      manual: "按手动顺序选第一个可调用的供应商",
    }
    const price = chosen.billing === "free" ? "免费" : `单价 ${money(chosen.priceUsd)}`
    return `${why[r.strategy]}：选中 ${chosen.provider}（${price}）。共比较 ${total} 个候选，其中 ${r.order.length} 个可调用。`
  }
  if (!total) return "已配置的供应商都不提供这个能力，添加提供它的供应商后再来比较。"
  const count = (s: string[]) => r.candidates.filter((c) => s.includes(c.status)).length
  const hints = [
    count(["needs_key"]) ? `${count(["needs_key"])} 个缺 Key` : "",
    count(["paid_not_authorized"]) ? `${count(["paid_not_authorized"])} 个未开付费` : "",
    count(["over_cap", "over_budget"]) ? `${count(["over_cap", "over_budget"])} 个超出上限` : "",
  ].filter(Boolean)
  return `现在没有可调用的供应商。${hints.length ? `候选里 ${hints.join("、")}，点行尾按钮处理后会立即重新比价。` : "调整策略或供应商设置后再试。"}`
}

/** Result badge of a log row. */
export const LOG_STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  ok: { label: "成功", variant: "secondary" },
  error: { label: "失败", variant: "destructive" },
  blocked: { label: "已拦截", variant: "outline" },
}

/** Why a call was blocked, by the code the core stored with it (policy codes and route candidate statuses). */
const LOG_BLOCK_REASON: Record<string, string> = {
  disabled_by_user: "你在工具列表里关掉了这个工具，所以没有调用。",
  needs_key: "还没填这个供应商的 Key，所以没有调用。",
  paid_not_authorized: "这是付费工具，这个供应商还没开启付费调用。",
  price_unknown: "这是付费工具，但没有公开单价。为避免意外扣费，一律不调用。",
  billing_unknown: "不知道这个工具是否收费。为避免意外扣费，一律不调用。",
  over_cap: "价格高于单次调用上限（供应商自己的上限或全局单次上限）。",
  over_budget: "这次调用会超出剩余的总预算。",
  not_free: "试运行只运行免费工具，这个工具不是免费的。",
  unavailable: "供应商目录里找不到这个工具，或它暂时不可用。",
  excluded_by_strategy: "当前的路由策略不使用这个供应商。",
  single_platform: "只有一个平台提供这个能力，不参与自动路由。",
}

/** The log row's outcome in plain Chinese, from its status, code and cost (never the CLI's English reason). */
export function logReason(l: { status: string; code?: string | null; cost_usd: number | null }): string {
  if (l.status === "ok") return l.cost_usd ? `调用成功，花费 ${money(l.cost_usd)}。` : "调用成功，没有花钱。"
  if (l.status === "error") return "调用失败：参数不对、供应商返回了错误，或网络出错。没有成功的调用不计花费。"
  return (l.code && LOG_BLOCK_REASON[l.code]) || "被安全规则拦下，没有调用（这条是旧记录，没有保存具体原因）。"
}

/** One-click fixes for a blocked log row: each opens the page where the setting lives. */
export type LogFix = "key" | "paid" | "cap" | "budget" | "tool"
export const LOG_FIX: Record<LogFix, { label: string; href: string }> = {
  key: { label: "去填该供应商的 Key", href: "#providers" },
  paid: { label: "去开启该供应商付费授权", href: "#providers" },
  cap: { label: "去调高该供应商单次上限", href: "#providers" },
  budget: { label: "去提高预算", href: "#settings" },
  tool: { label: "去重新打开这个工具", href: "#tools" },
}

export function logFixes(l: { status: string; code?: string | null }): LogFix[] {
  if (l.status !== "blocked") return []
  switch (l.code) {
    case "needs_key":
      return ["key"]
    case "paid_not_authorized":
      return ["paid"]
    case "over_cap":
      return ["cap", "budget"]
    case "over_budget":
      return ["budget"]
    case "disabled_by_user":
      return ["tool"]
    default:
      return []
  }
}

/** File name for an exported config, e.g. every-free-api-config-2026-12-11-1530.json (the bridge accepts only this shape). */
export function exportFileName(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0")
  return `every-free-api-config-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`
}

/** A failed config import in plain Chinese (the CLI's checks are in English). */
export function importErrorText(message: string): string {
  if (/not valid JSON/i.test(message)) return "这个文件不是有效的 JSON，可能不是 Every Free API 导出的配置。"
  if (/redacted value/i.test(message)) return "文件里有被打码的内容（***），请换成原来的值后再导入。"
  if (/Invalid config|must be/i.test(message)) return "这不是有效的 Every Free API 配置文件，可能来自其他软件，或被改坏了。当前配置没有变化。"
  return "导入失败，当前配置没有变化。"
}
