import { redactString, registerSecret } from "../core/redact.js";
import type { CallOptions, CallResult, Price, ProviderAdapter, ProviderCapabilities, Sourced, TestResult, ToolInfo } from "../core/types.js";
import { type ContractParam, errorResult, type FetchFn, HttpError, isNotFound, JsonHttp, liveUsd, missingKey, paramSchema, textResult } from "./common.js";

/**
 * o11 adapter (https://o11.ai). Wallet origin default https://go.o11.ai. Sources (2026-12-09):
 * https://docs.o11.ai/llms-full.txt, https://docs.o11.ai/http-api/, https://docs.o11.ai/pricing/,
 * https://docs.o11.ai/tool-contracts/.
 *   GET  /v1/tool-reference/index.json, /<sha>.json   free, no auth -> search (local match) / describe
 *   POST /v1/find_tools {query, limit, format}         card key      -> search with live prices
 *   POST /v1/inspect {id}                              card key      -> live price for describe
 *   POST /v1/call {tool, params, maxCostMicros}        card key      -> callTool (may cost)
 *   POST /v1/get_invocation {id, waitSeconds}          card key      -> wait for pending calls
 *   POST /v1/balance {}                                card key      -> getBalance
 * Amounts are micro-USD integer strings.
 */

export interface O11Options {
  id: string;
  baseUrl?: string;
  apiKey?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
}

export interface O11Price {
  micros?: string | number;
  basis?: string;
  evidence?: string;
  priceMaxMicros?: string | number;
  priceText?: string;
  unit?: string;
}

export interface O11ToolRef {
  id: string;
  provider?: string;
  name?: string;
  description?: string;
  request?: {
    method?: string;
    bodyType?: string;
    /**
     * Real references (2026-12) use `queryParams` / `pathParams` / `body`, each either a flat
     * `{name: {type, required, ...}}` map or a JSON-Schema object (`{type: "object", properties, required}`).
     * Older captures used `query` / `path`.
     */
    input?: {
      body?: ParamGroup;
      queryParams?: ParamGroup;
      pathParams?: ParamGroup;
      query?: ParamGroup;
      path?: ParamGroup;
      note?: string;
    };
  };
  authentication?: { requiresCustomerCredentials?: boolean; credentialProvider?: string };
  execution?: { effect?: string; availability?: string; unavailableReason?: string };
  capturedPrice?: O11Price | null;
  pricingNote?: string;
  notes?: string[];
}

interface O11FindItem {
  id: string;
  name?: string;
  provider?: string;
  description?: string;
  availability?: string;
  effect?: string;
  requiresCustomerCredentials?: boolean;
  price?: O11Price;
}

interface O11Receipt {
  id?: string;
  state?: string;
  result?: unknown;
  /** Receipt schema in https://docs.o11.ai/openapi.json: micro-USD string, null while pending. */
  billedMicros?: string | number | null;
  error?: unknown;
  [k: string]: unknown;
}

const PENDING = new Set(["queued", "executing", "waiting"]);
const STOP_WORDS = new Set(["a", "an", "the", "of", "for", "to", "and", "or", "by", "in", "on", "with", "api"]);

const usdFromMicros = (m: string | number | null | undefined): number | null => {
  if (m == null || m === "") return null;
  const n = Number(m);
  return Number.isFinite(n) ? n / 1e6 : null;
};

/** Price from find_tools/inspect (official-live) or from the captured tool reference (local-estimate). */
export function o11Price(p: O11Price | null | undefined, source: "official-live" | "local-estimate"): { billing: ToolInfo["billing"]; price: Sourced<Price> } {
  const basis = p?.basis;
  const usd = usdFromMicros(p?.micros);
  if (!p || usd == null || !basis) {
    return {
      billing: { value: "unknown", source: "unknown", note: "o11 did not give a price" },
      price: { value: null, source: "unknown", note: "o11 did not give a price" },
    };
  }
  const where = source === "official-live" ? "o11 find_tools/inspect" : "o11 tool-reference capturedPrice (snapshot; o11 says to use inspect/quote for your card)";
  if (basis === "free" && usd === 0) {
    return { billing: { value: "free", source, note: where }, price: { value: { usd: 0, model: "free" }, source, note: where } };
  }
  const max = usdFromMicros(p.priceMaxMicros);
  const varies = basis !== "call";
  const listed = varies && max != null ? Math.max(max, usd) : usd;
  return {
    billing: { value: "paid", source, note: where },
    price: {
      value: { usd: listed, model: basis, unit: p.unit, varies },
      source,
      note: `${where}; basis=${basis}${varies && max != null ? ` (max of range)` : ""}${p.evidence ? `; ${p.evidence}` : ""}`,
    },
  };
}

type ParamGroup = Record<string, unknown>;

/** Flatten one input group (flat param map or JSON-Schema object) into properties + required. */
function readGroup(g: ParamGroup | undefined, properties: Record<string, unknown>, required: string[]): void {
  if (!g || typeof g !== "object") return;
  if (g.type === "object" && g.properties && typeof g.properties === "object") {
    for (const [k, s] of Object.entries(g.properties as Record<string, Record<string, unknown>>)) {
      const { example, ...rest } = s ?? {};
      properties[k] = example !== undefined ? { ...rest, examples: [example] } : rest;
    }
    if (Array.isArray(g.required)) required.push(...(g.required as string[]));
    return;
  }
  for (const [k, p] of Object.entries(g as Record<string, ContractParam>)) {
    if (!p || typeof p !== "object") continue;
    properties[k] = paramSchema(p);
    if (p.required) required.push(k);
  }
}

export function o11RefToTool(t: O11ToolRef, live?: O11Price): ToolInfo {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  const input = t.request?.input;
  for (const group of [input?.pathParams ?? input?.path, input?.queryParams ?? input?.query, input?.body]) readGroup(group, properties, required);
  const { billing, price } = live ? o11Price(live, "official-live") : o11Price(t.capturedPrice, "local-estimate");
  const description = [
    t.description || t.name || t.id,
    t.request?.input?.note ? `Input notes: ${t.request.input.note}` : "",
    t.authentication?.requiresCustomerCredentials ? "Needs the user's own provider account (connection)." : "",
    t.execution?.effect && t.execution.effect !== "read" ? `Effect: ${t.execution.effect}` : "",
    ...(t.notes ?? []),
  ]
    .filter(Boolean)
    .join("\n");
  return {
    name: t.id,
    title: t.name,
    description,
    inputSchema: { type: "object", properties, ...(required.length ? { required } : {}) },
    tags: [t.provider, t.authentication?.credentialProvider, t.execution?.effect].filter((x): x is string => Boolean(x)),
    billing,
    price,
    meta: { method: t.request?.method, availability: t.execution?.availability },
    ...(t.execution?.availability && t.execution.availability !== "configured"
      ? { unavailable: `o11 availability=${t.execution.availability}${t.execution.unavailableReason ? `: ${t.execution.unavailableReason}` : ""}` }
      : {}),
  };
}

function findItemToTool(i: O11FindItem): ToolInfo {
  const { billing, price } = o11Price(i.price, "official-live");
  return {
    name: i.id,
    title: i.name,
    description: [i.description || i.name || i.id, i.requiresCustomerCredentials ? "Needs the user's own provider account (connection)." : "", i.availability && i.availability !== "configured" ? `Availability: ${i.availability}` : ""]
      .filter(Boolean)
      .join("\n"),
    // find_tools does not return input fields; describe (tool reference) does.
    inputSchema: { type: "object" },
    tags: [i.provider, i.effect].filter((x): x is string => Boolean(x)),
    billing,
    price,
  };
}

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

/** Rank tool-reference ids against a query by token overlap (the public index has ids only). */
export function rankIds(ids: string[], query: string, limit: number): string[] {
  const q = tokens(query);
  if (!q.length) return [];
  const scored: Array<[string, number]> = [];
  for (const id of ids) {
    const t = tokens(id);
    let score = 0;
    for (const w of q) if (t.some((x) => x === w || (w.length >= 4 && x.startsWith(w)))) score++;
    if (score) scored.push([id, score]);
  }
  scored.sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]));
  return scored.slice(0, limit).map(([id]) => id);
}

export class O11Adapter implements ProviderAdapter {
  readonly kind = "o11";
  readonly id: string;
  private readonly http: JsonHttp;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private index: Promise<Map<string, string>> | null = null;

  constructor(opts: O11Options) {
    this.id = opts.id;
    this.apiKey = opts.apiKey;
    registerSecret(opts.apiKey);
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.http = new JsonHttp("o11", (opts.baseUrl || "https://go.o11.ai").replace(/\/+$/, ""), opts.fetch ?? fetch, this.timeoutMs);
  }

  capabilities(): ProviderCapabilities {
    return {
      methods: ["searchTools", "describeTool", "callTool", "testConnection", "getBalance"],
      defaultBilling: { value: "unknown", source: "unknown", note: "o11 has free and paid tools; billing is set per tool" },
    };
  }

  private loadIndex(): Promise<Map<string, string>> {
    this.index ??= this.http
      .json<{ tools?: Array<{ id: string; file?: string; url?: string }> }>("/v1/tool-reference/index.json")
      .then((d) => new Map((d.tools ?? []).map((t) => [t.id, t.file ?? t.url?.split("/").pop() ?? ""])))
      .catch((e) => {
        this.index = null;
        throw e;
      });
    return this.index;
  }

  private async ref(id: string): Promise<O11ToolRef | null> {
    const file = (await this.loadIndex()).get(id);
    if (!file) return null;
    try {
      return await this.http.json<O11ToolRef>(`/v1/tool-reference/${encodeURIComponent(file)}`);
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  async searchTools(query: string, limit: number): Promise<ToolInfo[]> {
    if (this.apiKey) {
      const d = await this.http.json<{ items?: O11FindItem[] }>("/v1/find_tools", {
        token: this.apiKey,
        body: { query: query.slice(0, 200), limit, format: "detailed" },
      });
      return (d.items ?? []).slice(0, limit).map(findItemToTool);
    }
    const ids = rankIds([...(await this.loadIndex()).keys()], query, Math.min(limit, 20));
    const refs = await Promise.all(ids.map((id) => this.ref(id).catch(() => null)));
    return refs.filter((r): r is O11ToolRef => r !== null).map((r) => o11RefToTool(r));
  }

  async describeTool(name: string): Promise<ToolInfo | null> {
    const ref = await this.ref(name);
    let live: O11Price | undefined;
    if (this.apiKey) {
      // Free read. The OpenAPI file leaves the inspect response untyped, so read price defensively.
      try {
        const d = await this.http.json<{ price?: O11Price; tool?: { price?: O11Price } }>("/v1/inspect", { token: this.apiKey, body: { id: name } });
        live = d.price ?? d.tool?.price;
      } catch (e) {
        if (!ref && isNotFound(e)) return null;
        if (!(e instanceof HttpError) || e.status >= 500 || e.status === 401) throw e;
      }
    }
    if (!ref) return live ? findItemToTool({ id: name, price: live }) : null;
    return o11RefToTool(ref, live?.micros != null ? live : undefined);
  }

  hasCredentials(): boolean {
    return Boolean(this.apiKey);
  }

  async callTool(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult> {
    if (!this.apiKey) return { ...errorResult(missingKey(this.id, "o11")), state: "not_sent" };
    // Ceiling in micro-USD. "0" when no paid authorization: o11 then refuses anything that would cost money.
    const maxCostMicros = String(Math.max(0, Math.floor((opts.maxCostUsd ?? 0) * 1e6)));
    const r = await this.http.raw("/v1/call", {
      token: this.apiKey,
      // idempotencyKey: same key returns the same receipt instead of running again.
      body: { tool: name, params: args, maxCostMicros, ...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}) },
      signal: opts.signal ?? AbortSignal.timeout(this.timeoutMs),
    });
    if (!r.ok) {
      // 4xx: refused before running (validation, auth, cost ceiling). 5xx/408: may or may not have run.
      return { ...errorResult(`o11 HTTP ${r.status}: ${r.text.slice(0, 2000)}`), state: r.status >= 500 || r.status === 408 ? "unknown" : "not_sent" };
    }
    let rec = JSON.parse(r.text) as O11Receipt;
    const deadline = Date.now() + this.timeoutMs;
    while (rec.id && rec.state && PENDING.has(rec.state) && Date.now() < deadline && !opts.signal?.aborted) {
      rec = await this.http.json<O11Receipt>("/v1/get_invocation", { token: this.apiKey, body: { id: rec.id, waitSeconds: 25 } });
    }
    const billed = usdFromMicros(rec.billedMicros);
    const costUsd = billed != null ? liveUsd(billed, "o11 receipt billedMicros") : undefined;
    if (rec.state !== "succeeded") {
      // failed/cancelled are terminal; pending, awaiting_approval and unknown may still run or be charged.
      const state = rec.state === "failed" || rec.state === "cancelled" ? "failed" : "unknown";
      return textResult(false, `o11 call ${rec.state ?? "unknown"}: ${JSON.stringify(rec)}`, { error: `o11 ${rec.state ?? "error"}`, state, costUsd, providerCallId: rec.id });
    }
    const text = typeof rec.result === "string" ? rec.result : JSON.stringify(rec.result ?? rec);
    return textResult(true, text, { costUsd, providerCallId: rec.id });
  }

  async getBalance(): Promise<Sourced<number>> {
    if (!this.apiKey) throw new Error(missingKey(this.id, "o11"));
    const b = await this.http.json<{ availableMicros?: string; reservedMicros?: string; status?: string }>("/v1/balance", { token: this.apiKey, body: {} });
    const usd = usdFromMicros(b.availableMicros);
    if (usd == null) throw new Error("o11 /v1/balance returned no availableMicros");
    const reserved = usdFromMicros(b.reservedMicros);
    return liveUsd(usd, `o11 card spendable balance (status ${b.status ?? "?"}${reserved != null ? `, reserved $${reserved}` : ""})`);
  }

  async testConnection(): Promise<TestResult> {
    try {
      const n = (await this.loadIndex()).size;
      if (!n) return { ok: false, message: "tool reference reachable but empty" };
      if (!this.apiKey) return { ok: true, message: `tool reference reachable (${n} tools); no API key: search works, calls will fail`, details: { tools: n, keyConfigured: false } };
      const bal = await this.getBalance();
      return { ok: true, message: `tool reference reachable (${n} tools); key valid (spendable $${bal.value})`, details: { tools: n, keyConfigured: true } };
    } catch (e) {
      const msg = e instanceof HttpError && e.status === 401 ? "API key rejected (HTTP 401)" : (e as Error).message;
      return { ok: false, message: redactString(msg) };
    }
  }
}
