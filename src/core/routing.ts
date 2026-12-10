import { type BudgetState, decide, toolDisabledReason } from "./policy.js";
import type { Billing, ProviderConfig, RoutingStrategy, ToolInfo, ValueSource } from "./types.js";

/**
 * Deterministic candidate assessment and ordering for standard capabilities (ADR-0002).
 * Pure functions: no I/O, no clock, no randomness, no LLM.
 */

export type CandidateStatus =
  | "callable"
  | "needs_key"
  | "disabled_by_user"
  | "unavailable"
  | "single_platform"
  | "excluded_by_strategy"
  | "billing_unknown"
  | "price_unknown"
  | "paid_not_authorized"
  | "over_cap"
  | "over_budget";

/** Short labels for tables. "需要 Key" is the user-facing name for needs_key. */
export const STATUS_LABEL: Record<CandidateStatus, string> = {
  callable: "可调用 callable",
  needs_key: "需要 Key (key required)",
  disabled_by_user: "已关闭 disabled by user",
  unavailable: "不可用 unavailable",
  single_platform: "单平台实现，不路由 single platform",
  excluded_by_strategy: "策略排除 excluded by strategy",
  billing_unknown: "计费未知 billing unknown",
  price_unknown: "价格未知 price unknown",
  paid_not_authorized: "未授权付费 paid not authorized",
  over_cap: "超单次上限 over per-call cap",
  over_budget: "超总预算 over budget",
};

export interface Candidate {
  capability: string;
  implementation: string;
  provider: string;
  providerKind: string;
  tool: string;
  /** "<provider>/<tool>" as used by call_tool. */
  toolId: string;
  verification: string;
  billing: Billing;
  /** Listed price in USD for one call. 0 for free tools. null = unknown. */
  priceUsd: number | null;
  priceSource: ValueSource;
  priceModel?: string;
  priceVaries?: boolean;
  hasKey: boolean;
  status: CandidateStatus;
  reason: string;
  /** Ceiling to forward to the provider when callable. */
  maxCostUsd?: number;
  /** 1-based position in the strategy order; only for callable candidates. */
  rank?: number;
}

export interface AssessInput {
  capability: string;
  implementation: string;
  provider: ProviderConfig;
  tool: string;
  verification: string;
  /** Fresh tool info from the provider's catalog, or null if it could not be fetched. */
  info: ToolInfo | null;
  infoError?: string;
  hasKey: boolean;
  budget: BudgetState;
  /** Number of platforms that list this implementation. Fewer than MIN_PLATFORMS: compared only, never routed. */
  platforms?: number;
}

/** Same value as MIN_PLATFORMS in capabilities.ts (kept here so routing stays dependency-free). */
const MIN_PLATFORMS = 2;

export function assessCandidate(a: AssessInput): Candidate {
  const base = {
    capability: a.capability,
    implementation: a.implementation,
    provider: a.provider.id,
    providerKind: a.provider.kind,
    tool: a.tool,
    toolId: `${a.provider.id}/${a.tool}`,
    verification: a.verification,
    hasKey: a.hasKey,
  };
  const off = toolDisabledReason(a.provider, a.tool);
  if (off && !a.info) return { ...base, billing: "unknown", priceUsd: null, priceSource: "unknown", status: "disabled_by_user", reason: off };
  if (!a.info) {
    return { ...base, billing: "unknown", priceUsd: null, priceSource: "unknown", status: "unavailable", reason: a.infoError ?? "tool not found in the provider catalog" };
  }
  const billing: Billing = a.provider.billing ?? a.info.billing.value ?? "unknown";
  const listed = a.info.price.value?.usd ?? null;
  const priceUsd = billing === "free" ? (listed ?? 0) : a.info.price.source === "unknown" ? null : listed;
  const c: Candidate = {
    ...base,
    billing,
    priceUsd,
    priceSource: billing === "free" && listed == null ? (a.provider.billing ? "manual" : a.info.billing.source) : a.info.price.source,
    priceModel: a.info.price.value?.model,
    priceVaries: a.info.price.value?.varies,
    status: "callable",
    reason: "",
  };
  if (off) return { ...c, status: "disabled_by_user", reason: off };
  if (a.info.unavailable) return { ...c, status: "unavailable", reason: a.info.unavailable };
  if (a.platforms !== undefined && a.platforms < MIN_PLATFORMS)
    return { ...c, status: "single_platform", reason: `implementation ${a.implementation} is listed on ${a.platforms} platform; at least ${MIN_PLATFORMS} are required for routing` };
  if (!a.hasKey) return { ...c, status: "needs_key", reason: `provider "${a.provider.id}" has no key configured; it is never called, only compared` };
  const d = decide(a.provider, a.info, a.budget);
  if (!d.allowed) return { ...c, status: d.code as CandidateStatus, reason: d.reason };
  return { ...c, status: "callable", reason: d.reason, maxCostUsd: d.maxCostUsd };
}

const SOURCE_RANK: Record<ValueSource, number> = { "official-live": 0, manual: 1, "local-estimate": 2, unknown: 3 };

export interface OrderOptions {
  strategy: RoutingStrategy;
  /** Provider preference (ids). Providers not listed come after, in config order. */
  providerOrder: string[];
  /** Config order of all providers (final fallback for the preference index). */
  configOrder: string[];
  /** For manual: the providers to use, in order. Defaults to providerOrder. */
  manualProviders?: string[];
}

export interface RoutePlan {
  strategy: RoutingStrategy;
  /** Callable candidates in the order they will be tried. */
  order: Candidate[];
  /** Every candidate (callable first, in order; then the rest), for comparison tables. */
  all: Candidate[];
}

/** Sort and filter candidates by strategy. Same input always gives the same output. */
export function planRoute(cands: Candidate[], o: OrderOptions): RoutePlan {
  const pref = (p: string) => {
    const i = o.providerOrder.indexOf(p);
    if (i >= 0) return i;
    const j = o.configOrder.indexOf(p);
    return o.providerOrder.length + (j >= 0 ? j : o.configOrder.length);
  };
  const manual = o.manualProviders && o.manualProviders.length ? o.manualProviders : o.providerOrder;
  const isFree = (c: Candidate) => c.billing === "free";
  const price = (c: Candidate) => (c.priceUsd == null ? Number.POSITIVE_INFINITY : c.priceUsd);
  const tie = (a: Candidate, b: Candidate) =>
    pref(a.provider) - pref(b.provider) || SOURCE_RANK[a.priceSource] - SOURCE_RANK[b.priceSource] || (a.toolId < b.toolId ? -1 : a.toolId > b.toolId ? 1 : 0);
  // Price low to high; equal price -> provider preference -> price source -> tool id. Shared by Lowest Cost and the paid tail of Free First.
  const byPrice = (a: Candidate, b: Candidate) => price(a) - price(b) || tie(a, b);

  const cmp: Record<RoutingStrategy, (a: Candidate, b: Candidate) => number> = {
    "lowest-cost": byPrice,
    "free-only": (a, b) => pref(a.provider) - pref(b.provider) || tie(a, b),
    "free-first": (a, b) => Number(!isFree(a)) - Number(!isFree(b)) || byPrice(a, b),
    manual: (a, b) => manual.indexOf(a.provider) - manual.indexOf(b.provider) || byPrice(a, b),
  };

  const marked = cands.map((c) => {
    if (c.status !== "callable") return { ...c };
    if (o.strategy === "free-only" && !isFree(c)) return { ...c, status: "excluded_by_strategy" as const, reason: "Free Only: paid tool" };
    if (o.strategy === "manual" && !manual.includes(c.provider))
      return { ...c, status: "excluded_by_strategy" as const, reason: manual.length ? `Manual: provider not in [${manual.join(", ")}]` : "Manual: no providers given" };
    if (o.strategy === "lowest-cost" && c.priceUsd == null) return { ...c, status: "price_unknown" as const, reason: "Lowest Cost: price unknown" };
    if (o.strategy === "free-first" && !isFree(c) && c.priceUsd == null)
      return { ...c, status: "price_unknown" as const, reason: "Free First: paid tool with unknown price is not routed automatically" };
    return { ...c };
  });
  const order = marked.filter((c) => c.status === "callable").sort(cmp[o.strategy]);
  order.forEach((c, i) => (c.rank = i + 1));
  const rest = marked.filter((c) => c.status !== "callable").sort((a, b) => price(a) - price(b) || tie(a, b));
  return { strategy: o.strategy, order, all: [...order, ...rest] };
}

/** One sentence: why the first candidate was chosen. */
export function explainChoice(plan: RoutePlan, chosen: Candidate): string {
  const price = chosen.billing === "free" ? "free" : `$${chosen.priceUsd} (${chosen.priceSource})`;
  const others = plan.all.length - 1;
  const why: Record<RoutingStrategy, string> = {
    "free-only": "Free Only: first free provider in preference order",
    "free-first": chosen.billing === "free" ? "Free First: free provider available" : "Free First: no callable free provider, cheapest paid provider",
    "lowest-cost": "Lowest Cost: lowest listed price among callable candidates",
    manual: "Manual: first callable provider in the given order",
  };
  return `${why[plan.strategy]}; chose ${chosen.toolId} via ${chosen.implementation} at ${price}, rank ${chosen.rank} of ${plan.order.length} callable (${others} other candidate${others === 1 ? "" : "s"} compared).`;
}
