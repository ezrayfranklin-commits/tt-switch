import { redactString } from "../core/redact.js";
import type { Billing, CallOptions, CallResult, ProviderAdapter, ProviderCapabilities, Sourced, TestResult, ToolInfo } from "../core/types.js";
import { errorResult } from "./common.js";

/**
 * Wraps the generic MCP upstream adapter for a platform's official MCP server and adds what MCP lacks:
 * per-tool billing, a balance reader (the platform's REST API) and an allowlist. Tools not in `rules`
 * are hidden and refused, so account, key, payment and team tools on these servers stay unreachable.
 */

export interface McpToolRule {
  billing: Billing;
  /** Known per-call USD price. Leave unset when the price depends on the inner tool. */
  usd?: number;
  note: string;
}

export interface PricedMcpOptions {
  id: string;
  kind: string;
  upstream: ProviderAdapter;
  rules: Record<string, McpToolRule>;
  getBalance?: () => Promise<Sourced<number>>;
  /** Adjust arguments before the call, e.g. pass the authorized cost ceiling through. */
  prepareArgs?: (name: string, args: Record<string, unknown>, opts: CallOptions) => Record<string, unknown>;
}

export class PricedMcpAdapter implements ProviderAdapter {
  readonly id: string;
  readonly kind: string;

  constructor(private readonly opts: PricedMcpOptions) {
    this.id = opts.id;
    this.kind = opts.kind;
    if (!opts.upstream.listTools || !opts.upstream.callTool) throw new Error("PricedMcpAdapter needs an upstream with listTools and callTool");
  }

  capabilities(): ProviderCapabilities {
    return {
      methods: ["listTools", "callTool", "testConnection", ...(this.opts.getBalance ? (["getBalance"] as const) : [])],
      defaultBilling: { value: "unknown", source: "unknown", note: "set per tool by every-free-api rules" },
    };
  }

  private apply(t: ToolInfo, rule: McpToolRule): ToolInfo {
    const known = rule.billing === "free" ? 0 : rule.usd;
    return {
      ...t,
      tags: [...(t.tags ?? []), this.kind],
      billing: { value: rule.billing, source: "manual", note: rule.note },
      price: known === undefined ? { value: null, source: "unknown", note: rule.note } : { value: { usd: known }, source: "manual", note: rule.note },
    };
  }

  async listTools(): Promise<ToolInfo[]> {
    const tools = await this.opts.upstream.listTools!();
    return tools.filter((t) => Object.hasOwn(this.opts.rules, t.name)).map((t) => this.apply(t, this.opts.rules[t.name]));
  }

  async callTool(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult> {
    if (!Object.hasOwn(this.opts.rules, name)) return errorResult(`tool "${name}" of ${this.id} is not exposed by Every Free API (account, key or payment tools are hidden)`);
    const finalArgs = this.opts.prepareArgs ? this.opts.prepareArgs(name, args, opts) : args;
    return this.opts.upstream.callTool!(name, finalArgs, opts);
  }

  async getBalance(): Promise<Sourced<number>> {
    if (!this.opts.getBalance) throw new Error(`${this.id} has no balance API`);
    return this.opts.getBalance();
  }

  async testConnection(): Promise<TestResult> {
    try {
      const tools = await this.listTools();
      // The MCP server only lists tools for a valid key, so a successful list also checks the key.
      return { ok: true, status: "ok", keyChecked: true, message: `connected, ${tools.length} exposed tools`, details: { tools: tools.map((t) => t.name) } };
    } catch (e) {
      const msg = redactString((e as Error).message);
      return { ok: false, status: /\b401\b|unauthori[sz]ed/i.test(msg) ? "auth_failed" : "network_error", keyChecked: false, message: msg };
    } finally {
      await this.close();
    }
  }

  async close(): Promise<void> {
    await this.opts.upstream.close?.();
  }
}

const TR_READ = "every-free-api rule: ToolRouter catalog/account read, no charge documented";
const TR_RUN = "runs a catalog skill; price depends on the skill and ToolRouter has no per-call cost ceiling";

/** Allowlist for https://api.toolrouter.com/mcp (tools/list probed 2026-12-09). */
export const TOOLROUTER_MCP_RULES: Record<string, McpToolRule> = {
  discover: { billing: "free", note: TR_READ },
  credits_balance: { billing: "free", note: TR_READ },
  credits_usage: { billing: "free", note: TR_READ },
  job_list: { billing: "free", note: TR_READ },
  job_get: { billing: "free", note: TR_READ },
  use_tool: { billing: "paid", note: TR_RUN },
  route: { billing: "paid", note: TR_RUN },
};

const O11_READ = "o11 docs: discovery, inspection and balance reads do not buy a tool call (https://docs.o11.ai/mcp/)";

/** Allowlist for <wallet>/mcp with header `x-o11-tools: all` (tool names from https://docs.o11.ai/mcp/, 2026-12-09). */
export const O11_MCP_RULES: Record<string, McpToolRule> = {
  cards: { billing: "free", note: O11_READ },
  find_tools: { billing: "free", note: O11_READ },
  inspect: { billing: "free", note: O11_READ },
  providers: { billing: "free", note: O11_READ },
  quote: { billing: "free", note: O11_READ },
  balance: { billing: "free", note: O11_READ },
  get_invocation: { billing: "free", note: O11_READ },
  list_invocations: { billing: "free", note: O11_READ },
  call: { billing: "paid", note: "runs a provider tool; price depends on the tool (use the o11 HTTP preset for per-tool prices)" },
};

/** Pass the authorized ceiling to o11 `call` as maxCostMicros ("0" when paid calls are not authorized). */
export function o11PrepareArgs(name: string, args: Record<string, unknown>, opts: CallOptions): Record<string, unknown> {
  if (name !== "call") return args;
  return { ...args, maxCostMicros: String(Math.max(0, Math.floor((opts.maxCostUsd ?? 0) * 1e6))) };
}
