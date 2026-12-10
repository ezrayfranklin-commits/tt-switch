import { redactString, registerSecret } from "../core/redact.js";
import type { CallOptions, CallResult, Price, ProviderAdapter, ProviderCapabilities, Sourced, TestResult, ToolInfo } from "../core/types.js";
import { errorResult, type FetchFn, HttpError, isNotFound, JsonHttp, liveUsd, missingKey, textResult } from "./common.js";

/**
 * ToolRouter adapter (https://toolrouter.com). OpenAPI at https://api.toolrouter.com/openapi.json (2026-12-09):
 *   GET  /v1/tools/search?q=              free, no auth -> searchTools
 *   GET  /v1/tools/{tool}                 free, no auth -> describeTool
 *   POST /v1/tools/call {tool, skill, input}  key, may cost -> callTool
 *   GET  /v1/jobs/{jobId}                 key           -> poll async calls
 *   GET  /v1/billing/balance              key           -> getBalance
 * A ToolRouter tool has several skills; Every Free API names them "<tool>/<skill>".
 * Skill pricing is only "free" or "paid" and the call API has no cost ceiling, so paid skills get an
 * unknown price and the policy blocks them. Free skills run.
 */

export interface ToolRouterOptions {
  id: string;
  baseUrl?: string;
  apiKey?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
  pollMs?: number;
}

export interface TRSkill {
  name: string;
  displayName?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  pricing?: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; execution?: { estimatedSeconds?: number; mode?: string } };
}

export interface TRTool {
  name: string;
  displayName?: string;
  subtitle?: string;
  categories?: string[];
  skills?: TRSkill[];
  requirements?: Array<{ name: string; displayName?: string; description?: string }>;
}

interface TRCallResult {
  id?: string | null;
  status?: "success" | "error" | "pending";
  output?: unknown;
  usage?: { cost?: number; currency?: string };
  job_id?: string;
  error?: unknown;
  [k: string]: unknown;
}

interface TRJob {
  status?: "pending" | "running" | "completed" | "failed" | "cancelled";
  result?: unknown;
  error?: string;
}

const PAID_NOTE = "toolrouter lists this skill as paid without a price ($0.01 minimum, up to $15, dynamic); no per-call cost ceiling";

export function trPrice(pricing: string | undefined): { billing: ToolInfo["billing"]; price: Sourced<Price> } {
  if (pricing === "free") {
    const note = "toolrouter catalog: free skill";
    return { billing: { value: "free", source: "official-live", note }, price: { value: { usd: 0, model: "free" }, source: "official-live", note } };
  }
  if (pricing === "paid") {
    return { billing: { value: "paid", source: "official-live", note: PAID_NOTE }, price: { value: null, source: "unknown", note: PAID_NOTE } };
  }
  return {
    billing: { value: "unknown", source: "unknown", note: "toolrouter catalog has no pricing for this skill" },
    price: { value: null, source: "unknown", note: "toolrouter catalog has no pricing for this skill" },
  };
}

export function trSkillToTool(t: TRTool, s: TRSkill): ToolInfo {
  const { billing, price } = trPrice(s.pricing);
  const optionalKeys = (t.requirements ?? []).map((r) => r.displayName ?? r.name);
  const description = [
    s.description || s.displayName || s.name,
    `Tool: ${t.displayName ?? t.name}${t.subtitle ? ` (${t.subtitle})` : ""}`,
    s.annotations?.execution?.estimatedSeconds ? `Typical time: ~${s.annotations.execution.estimatedSeconds}s` : "",
    optionalKeys.length ? `Optional BYOK credentials: ${optionalKeys.slice(0, 5).join(", ")}${optionalKeys.length > 5 ? ", …" : ""}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    name: `${t.name}/${s.name}`,
    title: s.displayName ? `${t.displayName ?? t.name}: ${s.displayName}` : undefined,
    description,
    inputSchema: s.inputSchema && typeof s.inputSchema === "object" ? s.inputSchema : { type: "object" },
    tags: [t.name, ...(t.categories ?? [])],
    billing,
    price,
    meta: { readOnly: s.annotations?.readOnlyHint, destructive: s.annotations?.destructiveHint },
  };
}

export function parseTRName(name: string): { tool: string; skill: string } {
  const i = name.indexOf("/");
  if (i <= 0 || i === name.length - 1) throw new Error(`Invalid ToolRouter tool name "${name}". Expected "<tool>/<skill>".`);
  return { tool: name.slice(0, i), skill: name.slice(i + 1) };
}

export class ToolRouterAdapter implements ProviderAdapter {
  readonly kind = "toolrouter";
  readonly id: string;
  private readonly http: JsonHttp;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly pollMs: number;

  constructor(opts: ToolRouterOptions) {
    this.id = opts.id;
    this.apiKey = opts.apiKey;
    registerSecret(opts.apiKey);
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.pollMs = opts.pollMs ?? 2_000;
    this.http = new JsonHttp("toolrouter", (opts.baseUrl || "https://api.toolrouter.com").replace(/\/+$/, ""), opts.fetch ?? fetch, this.timeoutMs);
  }

  capabilities(): ProviderCapabilities {
    return {
      methods: ["searchTools", "describeTool", "callTool", "testConnection", "getBalance"],
      defaultBilling: { value: "unknown", source: "unknown", note: "toolrouter has free and paid skills; billing is set per skill" },
    };
  }

  async searchTools(query: string, limit: number): Promise<ToolInfo[]> {
    const d = await this.http.json<{ tools?: TRTool[] }>(`/v1/tools/search?${new URLSearchParams({ q: query })}`);
    const out: ToolInfo[] = [];
    for (const t of d.tools ?? []) for (const s of t.skills ?? []) if (out.length < limit) out.push(trSkillToTool(t, s));
    return out;
  }

  async describeTool(name: string): Promise<ToolInfo | null> {
    const { tool, skill } = parseTRName(name);
    try {
      const t = await this.http.json<TRTool>(`/v1/tools/${encodeURIComponent(tool)}`);
      const s = (t.skills ?? []).find((x) => x.name === skill);
      return s ? trSkillToTool(t, s) : null;
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  hasCredentials(): boolean {
    return Boolean(this.apiKey);
  }

  async callTool(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult> {
    if (!this.apiKey) return { ...errorResult(missingKey(this.id, "toolrouter")), state: "not_sent" };
    const { tool, skill } = parseTRName(name);
    const r = await this.http.raw("/v1/tools/call", {
      token: this.apiKey,
      body: { tool, skill, input: args },
      signal: opts.signal ?? AbortSignal.timeout(this.timeoutMs),
    });
    let res: TRCallResult = {};
    try {
      res = JSON.parse(r.text) as TRCallResult;
    } catch {
      /* non-JSON error body */
    }
    if (!r.ok && r.status !== 202) return errorResult(`toolrouter HTTP ${r.status}: ${r.text.slice(0, 2000)}`);
    const costUsd = typeof res.usage?.cost === "number" ? liveUsd(res.usage.cost, "toolrouter usage.cost") : undefined;
    if (res.status === "pending" && res.job_id) {
      const job = await this.poll(res.job_id, opts.signal);
      const ok = job.status === "completed";
      const text = ok ? JSON.stringify(job.result ?? job) : `toolrouter job ${job.status ?? "unknown"}: ${job.error ?? JSON.stringify(job)}`;
      return textResult(ok, text, { costUsd, providerCallId: res.job_id, ...(ok ? {} : { error: `toolrouter job ${job.status}` }) });
    }
    if (res.status !== "success") {
      return textResult(false, `toolrouter call ${res.status ?? "error"}: ${JSON.stringify(res)}`, { error: `toolrouter ${res.status ?? "error"}`, costUsd, providerCallId: res.id ?? undefined });
    }
    const text = typeof res.output === "string" ? res.output : JSON.stringify(res.output ?? res);
    return textResult(true, text, { costUsd, providerCallId: res.id ?? undefined });
  }

  private async poll(jobId: string, signal?: AbortSignal): Promise<TRJob> {
    const deadline = Date.now() + this.timeoutMs;
    let job: TRJob = { status: "pending" };
    while ((job.status === "pending" || job.status === "running") && Date.now() < deadline && !signal?.aborted) {
      await new Promise((res) => setTimeout(res, this.pollMs));
      job = await this.http.json<TRJob>(`/v1/jobs/${encodeURIComponent(jobId)}`, { token: this.apiKey });
    }
    return job;
  }

  async getBalance(): Promise<Sourced<number>> {
    if (!this.apiKey) throw new Error(missingKey(this.id, "toolrouter"));
    const b = await this.http.json<{ available_usd?: number; plan?: string }>("/v1/billing/balance", { token: this.apiKey });
    if (typeof b.available_usd !== "number") throw new Error("toolrouter /v1/billing/balance returned no available_usd");
    return liveUsd(b.available_usd, `toolrouter available credits (plan ${b.plan ?? "?"})`);
  }

  async testConnection(): Promise<TestResult> {
    try {
      const tools = await this.searchTools("screenshot", 1);
      if (!tools.length) return { ok: false, message: "catalog reachable but search returned nothing" };
      if (!this.apiKey) return { ok: true, message: "catalog reachable; no API key: search works, calls will fail", details: { sample: tools[0].name, keyConfigured: false } };
      const bal = await this.getBalance();
      return { ok: true, message: `catalog reachable; key valid (available $${bal.value})`, details: { sample: tools[0].name, keyConfigured: true } };
    } catch (e) {
      const msg = e instanceof HttpError && e.status === 401 ? "API key rejected (HTTP 401)" : (e as Error).message;
      return { ok: false, message: redactString(msg) };
    }
  }
}
