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

/** Preset order in the add dialog: common platforms first, then the rest (design 0001 §4.2). */
export const PRESET_GROUPS: Array<{ label: string; kinds: string[] }> = [
  { label: "常用工具平台", kinds: ["treg", "monid", "o11", "toolrouter"] },
  { label: "其他", kinds: ["mcp", "o11-mcp", "toolrouter-mcp", "mock"] },
]

/** Chinese one-liners for the presets (the CLI's own descriptions are English). */
export const PRESET_INFO: Record<string, { label: string; description: string }> = {
  treg: { label: "Treg", description: "工具网关，一个 Token 用上千个付费数据接口，可查余额。" },
  monid: { label: "Monid", description: "4,400+ 数据接口，按接口标价，含免费 sft 工具；不填 Key 也能搜索，可查余额。" },
  o11: { label: "o11", description: "8,000+ 工具，从带额度的卡里扣费；搜索使用公开目录，可查余额。" },
  toolrouter: { label: "ToolRouter", description: "430 个工具、1,800+ 技能。免费技能可用，付费技能没有公开单价，会被自动拦截。" },
  mcp: { label: "自定义 MCP", description: "任意 MCP 服务器：本地命令（stdio）或 HTTP / SSE 地址。" },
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
