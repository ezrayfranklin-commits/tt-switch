import type { Billing, ProviderConfig, ToolInfo } from "./types.js";

export interface PolicyDecision {
  allowed: boolean;
  reason: string;
  /** Effective billing after user overrides. */
  billing: Billing;
  /** USD ceiling to forward to the provider for paid calls. */
  maxCostUsd?: number;
}

/**
 * Spending policy. Default deny:
 *  - free tools run;
 *  - tools whose billing is unknown are blocked (could cost money);
 *  - paid tools need the provider's `allowPaid` plus a per-call ceiling, and a known price at or
 *    under that ceiling. Unknown price => blocked.
 */
export function decide(provider: ProviderConfig, tool: ToolInfo): PolicyDecision {
  const billing: Billing = provider.billing ?? tool.billing.value ?? "unknown";
  const id = provider.id;

  if (billing === "free") return { allowed: true, reason: "free tool", billing };

  if (billing === "unknown") {
    return {
      allowed: false,
      billing,
      reason:
        `Blocked: billing for ${id}/${tool.name} is unknown, so it may cost money. ` +
        `If this provider is free, the user can run: agent-switch provider set ${id} --billing free`,
    };
  }

  // Paid.
  const auth = provider.authorization;
  if (!auth.allowPaid || auth.maxCostPerCallUsd == null) {
    return {
      allowed: false,
      billing,
      reason:
        `Blocked: ${id}/${tool.name} is a paid tool and paid calls are not authorized for provider "${id}". ` +
        `The user can allow them with: agent-switch provider set ${id} --allow-paid --max-cost-usd <usd>`,
    };
  }
  const usd = tool.price.value?.usd;
  if (tool.price.source === "unknown" || usd == null) {
    return {
      allowed: false,
      billing,
      reason: `Blocked: price of ${id}/${tool.name} is unknown. Unknown-price paid calls are always blocked.`,
    };
  }
  if (usd > auth.maxCostPerCallUsd) {
    return {
      allowed: false,
      billing,
      reason: `Blocked: listed price $${usd} for ${id}/${tool.name} is above the per-call limit $${auth.maxCostPerCallUsd}.`,
    };
  }
  return {
    allowed: true,
    billing,
    maxCostUsd: auth.maxCostPerCallUsd,
    reason: `paid call authorized: listed $${usd} (${tool.price.source}) <= limit $${auth.maxCostPerCallUsd}`,
  };
}
