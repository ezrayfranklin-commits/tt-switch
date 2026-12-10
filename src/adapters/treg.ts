import { redactString, registerSecret } from "../core/redact.js";
import type { CallOptions, CallResult, ProviderAdapter, ProviderCapabilities, Sourced, TestResult, ToolInfo } from "../core/types.js";
import { type ContractParam, type FetchFn, isAuthRejected, JsonHttp, liveUsd, missingKey, noKeyResult, paramSchema, testFailure, truncate } from "./common.js";

/**
 * Treg adapter (https://treg.to). Uses the public HTTP API:
 *   GET  /catalog/search?q=...        free, no auth  -> searchTools
 *   GET  /catalog/endpoints/<id>      free, no auth  -> describeTool
 *   GET|POST /call/<id>               paid, X-Treg-Token -> callTool
 *   GET  /orgs                        free, X-Treg-Token -> key check (401 = key rejected)
 *   GET  /orgs/<org_id>/balance       free, X-Treg-Token -> getBalance (integer micro-USD)
 * Sources: ~/.treg/README.md, https://treg.to/llms.txt, https://treg.to/integrate.md (2026-12-09),
 * https://treg.to/openapi.json ("Org Balance": amounts are integer micro-USD `*_micro`, never compute
 * with the display USD twin; any member may read the figure) (2026-12-11).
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

/** One team from GET /orgs. Only the id is required; the rest is used for the note. */
interface TregOrg {
  id?: number | string;
  org_id?: number | string;
  name?: string;
  slug?: string;
}

/** Integer micro-USD balance fields, in order of preference. The USD display twin is never used. */
const BALANCE_FIELDS = ["balance_micro", "available_micro", "spendable_micro"] as const;
const HELD_FIELDS = ["held_micro", "reserved_micro", "holds_micro"] as const;

function microField(obj: unknown, fields: readonly string[]): { field: string; micro: number } | null {
  const scopes = [obj, (obj as { balance?: unknown } | null)?.balance];
  for (const scope of scopes) {
    if (!scope || typeof scope !== "object") continue;
    for (const f of fields) {
      const v = (scope as Record<string, unknown>)[f];
      const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : NaN;
      if (Number.isSafeInteger(n)) return { field: f, micro: n };
    }
  }
  return null;
}

function orgId(o: TregOrg): number | null {
  const v = o.id ?? o.org_id;
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) ? n : null;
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
  private readonly http: JsonHttp;

  constructor(opts: TregOptions) {
    this.id = opts.id;
    this.base = (opts.baseUrl || "https://treg.to").replace(/\/+$/, "");
    this.token = opts.token;
    registerSecret(opts.token);
    this.fetchFn = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.http = new JsonHttp("treg", this.base, this.fetchFn, this.timeoutMs);
  }

  capabilities(): ProviderCapabilities {
    return {
      methods: ["searchTools", "describeTool", "callTool", "testConnection", "getBalance"],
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
      const msg = missingKey(this.id);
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

  /** Free authenticated read: the teams this key belongs to. HTTP 401 means the key was rejected. */
  private async orgs(): Promise<TregOrg[]> {
    if (!this.token) throw new Error(missingKey(this.id));
    const list = await this.http.json<unknown>("/orgs", { headers: { "X-Treg-Token": this.token } });
    if (!Array.isArray(list)) throw new Error("treg /orgs did not return a list");
    return list as TregOrg[];
  }

  private async balanceOf(orgs: TregOrg[]): Promise<Sourced<number>> {
    const org = orgs.find((o) => orgId(o) != null);
    if (!org) throw new Error("treg /orgs returned no team for this key");
    const id = orgId(org)!;
    const b = await this.http.json<unknown>(`/orgs/${id}/balance?limit=1`, { headers: { "X-Treg-Token": this.token! } });
    const bal = microField(b, BALANCE_FIELDS);
    if (!bal) throw new Error(`treg /orgs/${id}/balance returned no integer micro-USD balance field (${BALANCE_FIELDS.join(", ")})`);
    const held = microField(b, HELD_FIELDS);
    const team = org.name || org.slug || `org ${id}`;
    const more = orgs.length > 1 ? `, first of ${orgs.length} teams` : "";
    return liveUsd(bal.micro / 1e6, `treg team balance (${team}${more}; ${bal.field}${held ? `, held $${held.micro / 1e6}` : ""})`);
  }

  /** Team prepaid balance in USD, from the integer micro-USD field. Free read; needs a key. */
  async getBalance(): Promise<Sourced<number>> {
    return this.balanceOf(await this.orgs());
  }

  /**
   * Free checks only: the public catalog, then (with a key) GET /orgs to verify the key and the team
   * balance. Nothing here calls a paid endpoint.
   */
  async testConnection(): Promise<TestResult> {
    let sample: string | undefined;
    try {
      const tools = await this.searchTools("reddit search", 1);
      if (!tools.length) return { ok: false, status: "network_error", keyChecked: false, message: "catalog reachable but returned no results" };
      sample = tools[0].name;
    } catch (e) {
      return testFailure(e);
    }
    if (!this.token) return noKeyResult(`catalog reachable (${this.base}); no token: search works, calls will fail`, { sample });
    let orgs: TregOrg[];
    try {
      orgs = await this.orgs();
    } catch (e) {
      return testFailure(e);
    }
    try {
      const bal = await this.balanceOf(orgs);
      return {
        ok: true,
        status: "ok",
        keyChecked: true,
        balanceUsd: bal.value,
        message: `catalog reachable; key valid (balance $${bal.value})`,
        details: { sample, keyConfigured: true, teams: orgs.length, balanceNote: bal.note },
      };
    } catch (e) {
      // The key passed /orgs; only the balance read failed (e.g. an unexpected response shape).
      const why = isAuthRejected(e) ? "HTTP 401" : redactString((e as Error).message);
      return {
        ok: true,
        status: "ok",
        keyChecked: true,
        balanceUsd: null,
        message: `catalog reachable; key valid (balance unavailable: ${why})`,
        details: { sample, keyConfigured: true, teams: orgs.length },
      };
    }
  }
}
