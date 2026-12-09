import { redactString, registerSecret } from "../core/redact.js";
import type { CallOptions, CallResult, Price, ProviderAdapter, ProviderCapabilities, Sourced, TestResult, ToolInfo } from "../core/types.js";
import { errorResult, type FetchFn, HttpError, isNotFound, JsonHttp, liveUsd, missingKey, textResult } from "./common.js";

/**
 * Monid adapter (https://monid.ai). HTTP API, OpenAPI at https://monid.ai/openapi.json (2026-12-09):
 *   GET  /public/v1/endpoints?q=&limit=              free, no auth  -> searchTools
 *   GET  /public/v1/providers/{p}/endpoints/{e}      free, no auth  -> describeTool (no input schema)
 *   POST /v1/inspect {provider, endpoint}            key            -> describeTool with input schema
 *   POST /v1/run {provider, endpoint, input, maxCost} key, may cost -> callTool
 *   GET  /v1/runs/{runId}                            key            -> poll async runs
 *   GET  /v1/wallet/balance                          key            -> getBalance
 * Tool names are "<monid provider><endpoint path>", e.g. "sft/free/reddit/search".
 * Monid's MCP server (https://mcp.monid.ai/v1) needs OAuth, so only the HTTP API is used.
 */

export interface MonidOptions {
  id: string;
  baseUrl?: string;
  apiKey?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
  /** Polling interval for async (202) runs. */
  pollMs?: number;
}

interface MonidAmount {
  value: number;
  currency?: string;
}

export interface MonidPrice {
  type?: string;
  amount?: MonidAmount;
  flatFee?: MonidAmount;
  per?: unknown;
  unit?: string;
}

export interface MonidEndpoint {
  provider: string;
  providerDisplayName?: string;
  endpoint: string;
  displayName?: string;
  displayDescription?: string;
  description?: string;
  summary?: string;
  method?: string;
  price?: MonidPrice | null;
  tags?: string[];
  categories?: string[];
  offer?: { label?: string; limits?: string } | null;
  notes?: string | string[];
  input?: { pathParams?: JsonSchema; queryParams?: JsonSchema; body?: JsonSchema; bodyType?: string };
}

type JsonSchema = { type?: string; properties?: Record<string, unknown>; required?: string[]; [k: string]: unknown };

interface MonidRun {
  runId?: string;
  status?: string;
  reason?: string;
  output?: unknown;
  billing?: { reportedCost?: { value: number; unit: "MICRO_DOLLAR" | "CENT" | "DOLLAR" } };
  [k: string]: unknown;
}

const TERMINAL = new Set(["COMPLETED", "FAILED", "BLOCKED", "STOPPED", "TIMED_OUT"]);
const BUCKETS = ["pathParams", "queryParams", "body"] as const;
type Bucket = (typeof BUCKETS)[number];

export function monidToolName(e: { provider: string; endpoint: string }): string {
  return `${e.provider}${e.endpoint.startsWith("/") ? "" : "/"}${e.endpoint}`;
}

export function parseMonidName(name: string): { provider: string; endpoint: string } {
  const i = name.indexOf("/");
  if (i <= 0 || i === name.length - 1) throw new Error(`Invalid Monid tool name "${name}". Expected "<provider>/<endpoint path>".`);
  return { provider: name.slice(0, i), endpoint: name.slice(i) };
}

function monidPrice(p: MonidPrice | null | undefined): { billing: ToolInfo["billing"]; price: Sourced<Price> } {
  const usd = p?.amount?.value;
  if (typeof usd !== "number" || (p?.amount?.currency && p.amount.currency !== "USD")) {
    return {
      billing: { value: "unknown", source: "unknown", note: "monid catalog did not list a USD price" },
      price: { value: null, source: "unknown", note: "monid catalog did not list a USD price" },
    };
  }
  const flat = p?.flatFee?.value ?? 0;
  const perCall = !p?.type || p.type === "PER_CALL";
  const free = usd === 0 && flat === 0 && perCall;
  const varies = !perCall || p?.per != null;
  return {
    billing: { value: free ? "free" : "paid", source: "official-live", note: "monid catalog price" },
    price: {
      value: { usd: usd + flat, model: p?.type, unit: p?.unit, varies },
      source: "official-live",
      note: varies
        ? `monid ${p?.type ?? "price"}: $${usd} per ${p?.unit ?? "unit"}${flat ? ` + $${flat} flat` : ""}; final cost depends on results, capped by maxCost`
        : "monid catalog price per call",
    },
  };
}

function mergeInput(input: MonidEndpoint["input"]): { schema: Record<string, unknown>; buckets: Record<string, Bucket> } | null {
  if (!input) return null;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  const buckets: Record<string, Bucket> = {};
  for (const b of BUCKETS) {
    const s = input[b];
    for (const [k, v] of Object.entries(s?.properties ?? {})) {
      properties[k] = v;
      buckets[k] = b;
    }
    for (const r of s?.required ?? []) if (!required.includes(r)) required.push(r);
  }
  return { schema: { type: "object", properties, ...(required.length ? { required } : {}) }, buckets };
}

export function monidEndpointToTool(e: MonidEndpoint): ToolInfo {
  const { billing, price } = monidPrice(e.price);
  const merged = mergeInput(e.input);
  const notes = Array.isArray(e.notes) ? e.notes.join("\n") : e.notes;
  const description = [
    e.summary || e.description || e.displayDescription || e.displayName || monidToolName(e),
    e.offer?.limits ? `Limits: ${e.offer.limits}` : "",
    notes ? `Notes: ${notes}` : "",
    merged ? "" : "Input schema not loaded (public catalog). Pass provider fields as arguments, or {body, queryParams, pathParams}.",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    name: monidToolName(e),
    title: e.displayName,
    description,
    inputSchema: merged?.schema ?? { type: "object" },
    tags: [...new Set([e.provider, e.providerDisplayName, ...(e.tags ?? []), ...(e.categories ?? [])].filter((x): x is string => Boolean(x)))],
    billing,
    price,
    meta: { method: e.method, buckets: merged?.buckets ?? null, bodyType: e.input?.bodyType },
  };
}

function reportedUsd(run: MonidRun): Sourced<number> | undefined {
  const c = run.billing?.reportedCost;
  if (!c || typeof c.value !== "number") return undefined;
  const div = c.unit === "MICRO_DOLLAR" ? 1e6 : c.unit === "CENT" ? 100 : 1;
  return liveUsd(c.value / div, `monid billing.reportedCost (${c.unit})`);
}

export class MonidAdapter implements ProviderAdapter {
  readonly kind = "monid";
  readonly id: string;
  private readonly http: JsonHttp;
  private readonly apiKey?: string;
  private readonly pollMs: number;
  private readonly timeoutMs: number;

  constructor(opts: MonidOptions) {
    this.id = opts.id;
    this.apiKey = opts.apiKey;
    registerSecret(opts.apiKey);
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.pollMs = opts.pollMs ?? 2_000;
    this.http = new JsonHttp("monid", (opts.baseUrl || "https://api.monid.ai").replace(/\/+$/, ""), opts.fetch ?? fetch, this.timeoutMs);
  }

  capabilities(): ProviderCapabilities {
    return {
      methods: ["searchTools", "describeTool", "callTool", "testConnection", "getBalance"],
      defaultBilling: { value: "unknown", source: "unknown", note: "monid has free and paid endpoints; billing is set per tool from the catalog" },
    };
  }

  async searchTools(query: string, limit: number): Promise<ToolInfo[]> {
    const q = new URLSearchParams({ q: query, limit: String(limit) });
    const data = await this.http.json<{ items?: MonidEndpoint[] }>(`/public/v1/endpoints?${q}`);
    return (data.items ?? []).slice(0, limit).map(monidEndpointToTool);
  }

  async describeTool(name: string): Promise<ToolInfo | null> {
    const { provider, endpoint } = parseMonidName(name);
    try {
      if (this.apiKey) {
        // Free: inspect returns the input schema and the current price for this workspace.
        const e = await this.http.json<MonidEndpoint>("/v1/inspect", { token: this.apiKey, body: { provider, endpoint } });
        return monidEndpointToTool({ ...e, provider: e.provider ?? provider, endpoint: e.endpoint ?? endpoint });
      }
      const e = await this.http.json<MonidEndpoint>(`/public/v1/providers/${encodeURIComponent(provider)}/endpoints/${encodeURIComponent(endpoint)}`);
      return monidEndpointToTool(e);
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  private buildInput(tool: ToolInfo | null, args: Record<string, unknown>): Record<Bucket, Record<string, unknown>> {
    const input: Record<Bucket, Record<string, unknown>> = { pathParams: {}, queryParams: {}, body: {} };
    const keys = Object.keys(args);
    // Explicit envelope: {body?, queryParams?, pathParams?}
    if (keys.length > 0 && keys.every((k) => (BUCKETS as readonly string[]).includes(k))) {
      for (const b of BUCKETS) if (args[b] && typeof args[b] === "object") input[b] = args[b] as Record<string, unknown>;
      return input;
    }
    const buckets = (tool?.meta as { buckets?: Record<string, Bucket> | null } | undefined)?.buckets ?? {};
    for (const [k, v] of Object.entries(args)) if (v !== undefined) input[buckets[k] ?? "body"][k] = v;
    return input;
  }

  hasCredentials(): boolean {
    return Boolean(this.apiKey);
  }

  async callTool(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult> {
    if (!this.apiKey) return { ...errorResult(missingKey(this.id, "monid")), state: "not_sent" };
    const { provider, endpoint } = parseMonidName(name);
    const tool = await this.describeTool(name);
    if (!tool) return { ...errorResult(`unknown monid endpoint ${name}`), state: "not_sent" };
    const input = this.buildInput(tool, args);
    const body: Record<string, unknown> = { provider, endpoint, input };
    // maxCost 0 lets only free runs through; Monid refuses an estimate above it with MAX_COST_EXCEEDED (no charge).
    body.maxCost = Number((opts.maxCostUsd ?? 0).toFixed(6));
    const headers = opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : undefined;
    const r = await this.http.raw("/v1/run", { token: this.apiKey, body, headers, signal: opts.signal ?? AbortSignal.timeout(this.timeoutMs) });
    let run: MonidRun = {};
    try {
      run = JSON.parse(r.text) as MonidRun;
    } catch {
      /* non-JSON error body */
    }
    if (!r.ok && r.status !== 202)
      return {
        ...errorResult(`monid HTTP ${r.status}: ${r.text.slice(0, 2000)}`, { costUsd: reportedUsd(run), providerCallId: run.runId }),
        state: r.status >= 500 || r.status === 408 ? "unknown" : "not_sent",
      };
    if (r.status === 202 || (run.status && !TERMINAL.has(run.status))) run = await this.poll(run, opts.signal);
    const costUsd = reportedUsd(run);
    const ok = run.status === "COMPLETED";
    if (!ok) {
      const why = run.status === "BLOCKED" ? `blocked by workspace control: ${run.reason ?? ""}` : `run ${run.status ?? "unknown"}`;
      const state = run.status === "BLOCKED" ? "not_sent" : run.status && TERMINAL.has(run.status) ? "failed" : "unknown";
      return textResult(false, `monid ${why}\n${JSON.stringify(run)}`, { error: `monid ${run.status ?? "error"}`, state, costUsd, providerCallId: run.runId });
    }
    const text = typeof run.output === "string" ? run.output : JSON.stringify(run.output ?? run);
    return textResult(true, text, { costUsd, providerCallId: run.runId });
  }

  private async poll(run: MonidRun, signal?: AbortSignal): Promise<MonidRun> {
    if (!run.runId) return run;
    const deadline = Date.now() + this.timeoutMs;
    let cur = run;
    while (!(cur.status && TERMINAL.has(cur.status)) && Date.now() < deadline) {
      if (signal?.aborted) break;
      await new Promise((res) => setTimeout(res, this.pollMs));
      cur = await this.http.json<MonidRun>(`/v1/runs/${encodeURIComponent(run.runId)}`, { token: this.apiKey });
    }
    return cur;
  }

  async getBalance(): Promise<Sourced<number>> {
    if (!this.apiKey) throw new Error(missingKey(this.id, "monid"));
    const b = await this.http.json<{ balance?: { value: number; currency?: string }; held?: { value: number } }>("/v1/wallet/balance", { token: this.apiKey });
    if (typeof b.balance?.value !== "number") throw new Error("monid /v1/wallet/balance returned no balance");
    return liveUsd(b.balance.value, `monid wallet balance (${b.balance.currency ?? "USD"})${b.held ? `, held $${b.held.value}` : ""}`);
  }

  async testConnection(): Promise<TestResult> {
    try {
      const tools = await this.searchTools("reddit search", 1);
      if (!tools.length) return { ok: false, message: "public catalog reachable but returned no results" };
      if (!this.apiKey) return { ok: true, message: "public catalog reachable; no API key: search works, calls will fail", details: { sample: tools[0].name, keyConfigured: false } };
      // Free authenticated check: reading the wallet balance does not spend.
      const bal = await this.getBalance();
      return { ok: true, message: `catalog reachable; key valid (balance $${bal.value})`, details: { sample: tools[0].name, keyConfigured: true } };
    } catch (e) {
      const msg = e instanceof HttpError && e.status === 401 ? "API key rejected (HTTP 401)" : (e as Error).message;
      return { ok: false, message: redactString(msg) };
    }
  }
}
