import i18n from "@/i18n"

import type { Billing, Strategy } from "./api"
import { money } from "./format"

const t = (key: string, opts?: Record<string, unknown>): string => i18n.t(key, opts ?? {})

/**
 * A record whose values are built when read, so every label follows the language picked in Settings.
 * `Object.keys` and `record[id]?.label` work as on a plain object.
 */
function live<K extends string, V>(keys: readonly K[], make: (k: K) => V): Record<K, V> {
  const o = {} as Record<K, V>
  for (const k of keys) Object.defineProperty(o, k, { get: () => make(k), enumerable: true })
  return o
}

const STRATEGIES = ["free-only", "free-first", "lowest-cost", "manual"] as const satisfies readonly Strategy[]
export const STRATEGY_INFO: Record<Strategy, { label: string; description: string }> = live(STRATEGIES, (s) => ({
  label: t(`strategy.${s}.label`),
  description: t(`strategy.${s}.description`),
}))

const BILLING_VARIANT = { free: "secondary", paid: "outline", unknown: "destructive" } as const
export const BILLING_INFO: Record<Billing, { label: string; variant: "secondary" | "outline" | "destructive" }> = live(
  Object.keys(BILLING_VARIANT) as Billing[],
  (b) => ({ label: t(`billing.${b}`), variant: BILLING_VARIANT[b] }),
)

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

export const WINDOW_LABEL: Record<"day" | "month" | "all", string> = live(["day", "month", "all"], (w) => t(`budgetWindow.${w}`))

/** Connection test result as the provider list shows it (phase-1 `TestResult.status`). */
type TestStatus = "ok" | "warning_no_key" | "auth_failed" | "network_error"
const TEST_STATUS_VARIANT = { ok: "default", warning_no_key: "secondary", auth_failed: "destructive", network_error: "destructive" } as const
export const TEST_STATUS_INFO: Record<TestStatus, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = live(
  Object.keys(TEST_STATUS_VARIANT) as TestStatus[],
  (s) => ({ label: t(`testStatus.${s}`), variant: TEST_STATUS_VARIANT[s] }),
)

/** Preset pills on the add page: the four platforms, then Other (any MCP address). */
export const PRESET_PILLS: string[] = ["treg", "monid", "o11", "toolrouter", "mcp"]

/** Low-key presets under "More presets / testing": the platforms' official MCP endpoints and the offline Mock. */
export const MORE_PRESETS: string[] = ["o11-mcp", "toolrouter-mcp", "mock"]

/** Short pill text where it differs from the preset label. */
export const PILL_LABEL: Record<string, string> = live(["mcp"], (k) => t(`presets.${k}.pill`))

/** Translated one-liners for the presets (the CLI's own descriptions are terse English). */
const PRESETS = ["treg", "monid", "o11", "toolrouter", "mcp", "o11-mcp", "toolrouter-mcp", "mock"]
export const PRESET_INFO: Record<string, { label: string; description: string }> = live(PRESETS, (k) => ({
  label: t(`presets.${k}.label`),
  description: t(`presets.${k}.description`),
}))

export const QUICK_CAPS_USD = [0.01, 0.05, 0.1, 0.5]

/** "default" on a plain MCP server means the price is unknown (MCP publishes no prices); platforms price per tool. */
export function effectiveBilling(p: { kind: string; billing: string }): string {
  return p.billing === "default" && p.kind === "mcp" ? "unknown" : p.billing
}

/** Where a price came from (design 0001 §4.3: official live / local estimate / unknown). */
export const PRICE_SOURCE_LABEL: Record<string, string> = live(["official-live", "local-estimate", "manual", "unknown"], (k) =>
  t(`priceSource.${k}`),
)

/** The keywords tool catalogs understand; their search is English-only. */
export const EXAMPLE_KEYWORDS = ["reddit", "weather", "scrape", "youtube"]

/** Fix offered at the end of a comparison row. */
export type RouteFix = "key" | "paid" | "cap"

/** Label and fix per candidate status. The CLI's `reason` is terse English and never shown. */
const CANDIDATE_FIX: Record<string, RouteFix | undefined> = {
  callable: undefined,
  needs_key: "key",
  disabled_by_user: undefined,
  unavailable: undefined,
  single_platform: undefined,
  excluded_by_strategy: undefined,
  billing_unknown: undefined,
  price_unknown: undefined,
  paid_not_authorized: "paid",
  over_cap: "cap",
  over_budget: "cap",
}
export const CANDIDATE_STATUS: Record<string, { label: string; fix?: RouteFix }> = live(Object.keys(CANDIDATE_FIX), (s) => ({
  label: t(`candidate.status.${s}`),
  ...(CANDIDATE_FIX[s] ? { fix: CANDIDATE_FIX[s] } : {}),
}))

/** The row-end fix for a candidate, if one would help. Allowing paid calls does not help a tool without a price. */
export function candidateFix(c: Pick<CandidateLike, "status" | "priceUsd">): RouteFix | undefined {
  const fix = CANDIDATE_FIX[c.status]
  return fix === "paid" && c.priceUsd == null ? undefined : fix
}

export const FIX_LABEL: Record<RouteFix, string> = live(["key", "paid", "cap"], (f) => t(`candidate.fix.${f}`))

type CandidateLike = { provider: string; status: string; billing: string; priceUsd: number | null; rank?: number }
type RouteLike = {
  strategy: Strategy
  routable: boolean
  chosen: string | null
  order: string[]
  candidates: Array<CandidateLike & { toolId: string }>
  budget: { remainingUsd: number | null }
}

/** Why a candidate has its status, in plain words. */
export function candidateReason(c: CandidateLike, r: Pick<RouteLike, "strategy" | "budget">): string {
  const k = "candidate.reason."
  const price = money(c.priceUsd)
  switch (c.status) {
    case "callable":
      return c.rank ? t(`${k}callableRank`, { rank: c.rank }) : t(`${k}callable`)
    case "needs_key":
      return t(`${k}needs_key`, { provider: c.provider })
    case "disabled_by_user":
    case "unavailable":
    case "single_platform":
    case "billing_unknown":
    case "price_unknown":
      return t(k + c.status)
    case "excluded_by_strategy":
      return r.strategy === "free-only" ? t(`${k}excludedFreeOnly`) : t(`${k}excludedManual`)
    case "paid_not_authorized":
      return c.priceUsd == null ? t(`${k}paidNoPrice`, { provider: c.provider }) : t(`${k}paidNotAuthorized`, { provider: c.provider, price })
    case "over_cap":
      return t(`${k}over_cap`, { price })
    case "over_budget":
      return t(`${k}over_budget`, { price, remaining: money(r.budget.remainingUsd) })
    default:
      return ""
  }
}

/** One sentence on the route result, in plain words (replaces the CLI's English explanation). */
export function routeSummary(r: RouteLike): string {
  const k = "route.summary."
  if (!r.routable) return t(`${k}notRoutable`)
  const chosen = r.candidates.find((c) => c.toolId === r.chosen)
  const total = r.candidates.length
  if (chosen) {
    const why =
      r.strategy === "free-first" ? t(chosen.billing === "free" ? `${k}why.freeFirstFree` : `${k}why.freeFirstPaid`) : t(`${k}why.${r.strategy}`)
    const price = chosen.billing === "free" ? t("billing.free") : t(`${k}unitPrice`, { price: money(chosen.priceUsd) })
    return t(`${k}chosen`, { why, provider: chosen.provider, price, total, callable: r.order.length })
  }
  if (!total) return t(`${k}noCandidates`)
  const count = (s: string[]) => r.candidates.filter((c) => s.includes(c.status)).length
  const hints = [
    count(["needs_key"]) ? t(`${k}hint.needsKey`, { count: count(["needs_key"]) }) : "",
    count(["paid_not_authorized"]) ? t(`${k}hint.paidOff`, { count: count(["paid_not_authorized"]) }) : "",
    count(["over_cap", "over_budget"]) ? t(`${k}hint.overCap`, { count: count(["over_cap", "over_budget"]) }) : "",
  ].filter(Boolean)
  return hints.length ? t(`${k}noneCallableHints`, { hints: hints.join(t("common.listSep")) }) : t(`${k}noneCallable`)
}

/** Result badge of a log row. */
const LOG_STATUS_VARIANT = { ok: "secondary", error: "destructive", blocked: "outline" } as const
export const LOG_STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = live(
  Object.keys(LOG_STATUS_VARIANT) as (keyof typeof LOG_STATUS_VARIANT)[],
  (s) => ({ label: t(`logs.status.${s}`), variant: LOG_STATUS_VARIANT[s] }),
)

/** Codes the core stores with a blocked call (policy codes and route candidate statuses) that have an explanation. */
const LOG_BLOCK_CODES = [
  "disabled_by_user",
  "needs_key",
  "paid_not_authorized",
  "price_unknown",
  "billing_unknown",
  "over_cap",
  "over_budget",
  "not_free",
  "unavailable",
  "excluded_by_strategy",
  "single_platform",
]

/** The log row's outcome in plain words, from its status, code and cost (never the CLI's English reason). */
export function logReason(l: { status: string; code?: string | null; cost_usd: number | null }): string {
  if (l.status === "ok") return l.cost_usd ? t("logs.reason.okPaid", { cost: money(l.cost_usd) }) : t("logs.reason.okFree")
  if (l.status === "error") return t("logs.reason.error")
  return l.code && LOG_BLOCK_CODES.includes(l.code) ? t(`logs.blockReason.${l.code}`) : t("logs.reason.blockedOld")
}

/** One-click fixes for a blocked log row: each opens the page where the setting lives. */
export type LogFix = "key" | "paid" | "cap" | "budget" | "tool"
const LOG_FIX_HREF: Record<LogFix, string> = { key: "#providers", paid: "#providers", cap: "#providers", budget: "#settings", tool: "#tools" }
export const LOG_FIX: Record<LogFix, { label: string; href: string }> = live(Object.keys(LOG_FIX_HREF) as LogFix[], (f) => ({
  label: t(`logs.fix.${f}`),
  href: LOG_FIX_HREF[f],
}))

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

/** File name for an exported config, e.g. tt-switch-config-2026-12-11-1530.json (the bridge accepts only this shape). */
export function exportFileName(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0")
  return `tt-switch-config-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`
}

/** A failed config import in plain words (the CLI's checks are in English). */
export function importErrorText(message: string): string {
  if (/not valid JSON/i.test(message)) return t("importError.notJson")
  if (/redacted value/i.test(message)) return t("importError.redacted")
  if (/Invalid config|must be/i.test(message)) return t("importError.invalid")
  return t("importError.failed")
}
