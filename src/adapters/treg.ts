import { redactString, registerSecret } from "../core/redact.js";
import type { CallOptions, CallResult, ProviderAdapter, ProviderCapabilities, TestResult, ToolInfo } from "../core/types.js";
import { type ContractParam, type FetchFn, paramSchema, truncate } from "./common.js";

/**
 * Treg adapter (https://treg.to). Uses the public HTTP API:
 *   GET  /catalog/search?q=...        free, no auth  -> searchTools
 *   GET  /catalog/endpoints/<id>      free, no auth  -> describeTool
 *   GET|POST /call/<id>               paid, X-Treg-Token -> callTool
 * Sources: ~/.treg/README.md, https://treg.to/llms.txt, https://treg.to/integrate.md (2026-12-09).
 * The catalog has thousands of endpoints, so it is searched remotely instead of listed.
 */

export interface TregOptions {
  id: string;
  baseUrl?: string;
  token?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
}

type TregParam = ContractParam;

interface TregCost {
  type?: string;
  value?: number;
  currency?: string;
  unit?: string;
  usd?: number;
  varies?: boolean;
  source?: string;
  confidence?: string;
  checked?: string | null;
  note?: string;
}

export interface TregEndpoint {
  id: string;
  provider?: string;
  provider_display?: string;
  name?: string;
  summary?: string;
  method?: string;
  kind?: string;
  domain?: string;
  capability?: string;
  capability_description?: string;
  platform?: string;
  platform_label?: string;
  cost?: TregCost | null;
  status?: string | null;
  superseded_by?: string | null;
  input?: { queryParams?: Record<string, TregParam>; body?: Record<string, TregParam>; pathParams?: Record<string, TregParam>; bodyType?: string; note?: string };
}

export function endpointToTool(e: TregEndpoint): ToolInfo {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  const query: string[] = [];
  const body: string[] = [];
  const groups: Array<[Record<string, TregParam> | undefined, string[]]> = [
    [e.input?.queryParams, query],
    [e.input?.pathParams, query],
    [e.input?.body, body],
  ];
  for (const [group, bucket] of groups) {
    for (const [k, p] of Object.entries(group ?? {})) {
      properties[k] = paramSchema(p);
      bucket.push(k);
      if (p.required) required.push(k);
    }
  }
  const cost = e.cost ?? null;
  const usd = typeof cost?.usd === "number" ? cost.usd : null;
  const description = [e.summary || e.name || e.id, e.input?.note ? `Input notes: ${e.input.note}` : "", e.status ? `Status: ${e.status}` : "", e.superseded_by ? `Superseded by ${e.superseded_by}` : ""]
    .filter(Boolean)
    .join("\n");
  return {
    name: e.id,
    title: e.name,
    description,
    inputSchema: { type: "object", properties, ...(required.length ? { required } : {}) },
    tags: [e.provider, e.provider_display, e.platform, e.platform_label, e.capability, e.capability_description, e.domain, e.kind].filter(
      (x): x is string => typeof x === "string" && x.length > 0,
    ),
    // Treg bills every call to the team balance (calls on the team's own provider keys may be unbilled).
    billing: { value: "paid", source: "official-live", note: "treg bills calls to the prepaid balance" },
    price:
      usd == null
        ? { value: null, source: "unknown", note: "treg catalog did not list a USD price" }
        : {
            value: { usd, model: cost?.type, unit: cost?.unit, varies: Boolean(cost?.varies) || cost?.type === "per_result" },
            source: "official-live",
            note: `treg catalog cost.source=${cost?.source ?? "?"} confidence=${cost?.confidence ?? "?"}${cost?.note ? `; ${cost.note}` : ""}`,
            checkedAt: cost?.checked ?? undefined,
          },
    meta: { method: (e.method || "GET").toUpperCase(), query, body },
  };
}

export class TregAdapter implements ProviderAdapter {
  readonly kind = "treg";
  readonly id: string;
  private readonly base: string;
  private readonly token?: string;
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;

  constructor(opts: TregOptions) {
    this.id = opts.id;
    this.base = (opts.baseUrl || "https://treg.to").replace(/\/+$/, "");
    this.token = opts.token;
    registerSecret(opts.token);
    this.fetchFn = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  capabilities(): ProviderCapabilities {
    return {
      methods: ["searchTools", "describeTool", "callTool", "testConnection"],
      defaultBilling: { value: "paid", source: "official-live", note: "treg bills calls to the prepaid balance" },
    };
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.fetchFn(this.base + path, {
      headers: { accept: "application/json", "user-agent": "every-free-api/0.1" },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`treg ${path.split("?")[0]} -> HTTP ${res.status}: ${redactString(text.slice(0, 300))}`);
    return JSON.parse(text) as T;
  }

  async searchTools(query: string, limit: number): Promise<ToolInfo[]> {
    const q = new URLSearchParams({ q: query, limit: String(limit) });
    const data = await this.getJson<{ results?: TregEndpoint[] }>(`/catalog/search?${q}`);
    return (data.results ?? []).slice(0, limit).map(endpointToTool);
  }

  async describeTool(name: string): Promise<ToolInfo | null> {
    try {
      const data = await this.getJson<{ endpoint?: TregEndpoint }>(`/catalog/endpoints/${encodeURIComponent(name)}`);
      return data.endpoint ? endpointToTool(data.endpoint) : null;
    } catch (e) {
      if (/HTTP 404/.test((e as Error).message)) return null;
      throw e;
    }
  }

  hasCredentials(): boolean {
    return Boolean(this.token);
  }

  async callTool(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult> {
    if (!this.token) {
      const msg = `No Treg token configured for provider "${this.id}". The user can add one with: every-free-api provider add treg --key-stdin`;
      return { ok: false, error: msg, state: "not_sent", content: [{ type: "text", text: msg }] };
    }
    const tool = await this.describeTool(name);
    if (!tool) return { ok: false, error: `unknown treg endpoint ${name}`, state: "not_sent", content: [{ type: "text", text: `unknown treg endpoint ${name}` }] };
    const meta = tool.meta as { method: string; query: string[]; body: string[] };
    const method = meta.method === "GET" ? "GET" : "POST";

    const qs = new URLSearchParams();
    const body: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(args)) {
      if (v === undefined) continue;
      const toBody = method !== "GET" && (meta.body.includes(k) || !meta.query.includes(k));
      if (toBody) body[k] = v;
      else qs.set(k, typeof v === "string" ? v : JSON.stringify(v));
    }
    const headers: Record<string, string> = {
      "X-Treg-Token": this.token,
      accept: "application/json",
      "user-agent": "every-free-api/0.1",
    };
    // Per-call USD ceiling; treg refuses with 402 route_max_cost (no charge) if the reserve exceeds it.
    if (opts.maxCostUsd != null) headers["X-Treg-Route-Max-Cost"] = String(opts.maxCostUsd);
    // Same key => Treg returns the stored answer and charges 0 (X-Treg-Cost-Micro: 0).
    if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
    if (method !== "GET") headers["content-type"] = "application/json";

    const url = `${this.base}/call/${encodeURIComponent(name)}${qs.size ? `?${qs}` : ""}`;
    const res = await this.fetchFn(url, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(body),
      signal: opts.signal ?? AbortSignal.timeout(this.timeoutMs),
    });
    const text = truncate(await res.text());
    const micro = res.headers.get("x-treg-cost-micro");
    const callId = res.headers.get("x-treg-call-id") ?? undefined;
    const costUsd =
      micro != null
        ? { value: Number(micro) / 1e6, source: "official-live" as const, note: "X-Treg-Cost-Micro" }
        : res.ok
          ? { value: 0, source: "official-live" as const, note: "no X-Treg-Cost-Micro header: not metered (own key)" }
          : undefined;
    const safe = redactString(text);
    if (!res.ok) {
      // X-Treg-Error: 1 marks Treg's own refusal (auth, balance, route_max_cost, validation): the upstream was not called.
      const own = res.headers.get("x-treg-error") === "1";
      const code = res.headers.get("x-treg-error-code") ?? undefined;
      return {
        ok: false,
        error: `treg HTTP ${res.status}${code ? ` ${code}` : ""}`,
        state: own ? "not_sent" : res.status >= 500 || res.status === 408 ? "unknown" : "failed",
        noFailover: res.status === 451 || undefined,
        costUsd,
        providerCallId: callId,
        content: [{ type: "text", text: `treg HTTP ${res.status}: ${safe}` }],
      };
    }
    return { ok: true, costUsd, providerCallId: callId, content: [{ type: "text", text: safe }] };
  }

  async testConnection(): Promise<TestResult> {
    try {
      const tools = await this.searchTools("reddit search", 1);
      const ok = tools.length > 0;
      return {
        ok,
        message: ok
          ? `catalog reachable (${this.base}); token ${this.token ? "configured (not verified: no free authenticated check is used)" : "not configured: search works, calls will fail"}`
          : "catalog reachable but returned no results",
        details: { sample: tools[0]?.name, tokenConfigured: Boolean(this.token) },
      };
    } catch (e) {
      return { ok: false, message: redactString((e as Error).message) };
    }
  }
}
