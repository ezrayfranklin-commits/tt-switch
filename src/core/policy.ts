import type { Billing, ProviderConfig, ToolInfo, ToolPolicy } from "./types.js";

export type PolicyCode =
  | "free"
  | "paid_ok"
  | "disabled_by_user"
  | "billing_unknown"
  | "paid_not_authorized"
  | "price_unknown"
  | "over_cap"
  | "over_budget";

/** Whether the user's per-tool switch leaves `tool` on. */
export function toolEnabled(policy: ToolPolicy | undefined, tool: string): boolean {
  if (!policy || policy.mode === "all") return true;
  const listed = policy.tools.includes(tool);
  return policy.mode === "allowlist" ? listed : !listed;
}

/** Refusal text for a tool the user turned off, or null if it is on. */
export function toolDisabledReason(provider: ProviderConfig, tool: string): string | null {
  if (toolEnabled(provider.toolPolicy, tool)) return null;
  const how =
    provider.toolPolicy?.mode === "allowlist" ? `it is not in the allowlist of provider "${provider.id}"` : `it is in the denylist of provider "${provider.id}"`;
  return `Blocked: ${provider.id}/${tool} is turned off by the user (${how}). The user can turn it back on with: every-free-api provider set ${provider.id} --enable-tool ${tool}`;
}

export interface PolicyDecision {
  allowed: boolean;
  code: PolicyCode;
  reason: string;
  /** Effective billing after user overrides. */
  billing: Billing;
  /** USD ceiling to forward to the provider for paid calls. */
  maxCostUsd?: number;
}

/** Global budget state, computed by the router from config and the call log. */
export interface BudgetState {
  /** Global per-call ceiling (config.budget.maxPerCallUsd). */
  maxPerCallUsd?: number;
  /** maxTotalUsd minus what was spent in the window. Undefined = no total cap. */
  remainingUsd?: number;
}

const fmt = (n: number) => `$${Number(n.toFixed(6))}`;

/**
 * Spending policy. Default deny:
 *  - tools the user switched off (toolPolicy) never run;
 *  - free tools run;
 *  - tools whose billing is unknown are blocked (could cost money);
 *  - paid tools need the provider's `allowPaid` plus a per-call ceiling, and a known price at or
 *    under that ceiling, under the global per-call cap and within the remaining total budget.
 *    Unknown price => blocked.
 */
export function decide(provider: ProviderConfig, tool: ToolInfo, budget: BudgetState = {}): PolicyDecision {
  const billing: Billing = provider.billing ?? tool.billing.value ?? "unknown";
  const id = provider.id;

  const off = toolDisabledReason(provider, tool.name);
  if (off) return { allowed: false, code: "disabled_by_user", billing, reason: off };

  if (billing === "free") return { allowed: true, code: "free", reason: "free tool", billing };

  if (billing === "unknown") {
    return {
      allowed: false,
      code: "billing_unknown",
      billing,
      reason:
        `Blocked: billing for ${id}/${tool.name} is unknown, so it may cost money. ` +
        `If this provider is free, the user can run: every-free-api provider set ${id} --billing free`,
    };
  }

  // Paid.
  const auth = provider.authorization;
  if (!auth.allowPaid || auth.maxCostPerCallUsd == null) {
    return {
      allowed: false,
      code: "paid_not_authorized",
      billing,
      reason:
        `Blocked: ${id}/${tool.name} is a paid tool and paid calls are not authorized for provider "${id}". ` +
        `The user can allow them with: every-free-api provider set ${id} --allow-paid --max-cost-usd <usd>`,
    };
  }
  const usd = tool.price.value?.usd;
  if (tool.price.source === "unknown" || usd == null) {
    return {
      allowed: false,
      code: "price_unknown",
      billing,
      reason: `Blocked: price of ${id}/${tool.name} is unknown. Unknown-price paid calls are always blocked.`,
    };
  }
  const cap = budget.maxPerCallUsd != null ? Math.min(auth.maxCostPerCallUsd, budget.maxPerCallUsd) : auth.maxCostPerCallUsd;
  if (usd > cap) {
    const which = cap === auth.maxCostPerCallUsd ? `provider "${id}" per-call limit` : "global per-call budget";
    return { allowed: false, code: "over_cap", billing, reason: `Blocked: listed price ${fmt(usd)} for ${id}/${tool.name} is above the ${which} ${fmt(cap)}.` };
  }
  if (budget.remainingUsd != null && usd > budget.remainingUsd) {
    return {
      allowed: false,
      code: "over_budget",
      billing,
      reason: `Blocked: listed price ${fmt(usd)} for ${id}/${tool.name} exceeds the remaining total budget ${fmt(Math.max(0, budget.remainingUsd))}. The user can raise it with: every-free-api budget set --max-total-usd <usd>`,
    };
  }
  const ceiling = budget.remainingUsd != null ? Math.min(cap, budget.remainingUsd) : cap;
  return {
    allowed: true,
    code: "paid_ok",
    billing,
    maxCostUsd: ceiling,
    reason: `paid call authorized: listed ${fmt(usd)} (${tool.price.source}) <= limit ${fmt(ceiling)}`,
  };
}
