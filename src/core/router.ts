import { createHash, randomUUID } from "node:crypto";
import { Ajv } from "ajv";
import { type Capability, CapabilityRegistry, checkSchema, mapInput, mapOutput, platformsOf, unroutableReason } from "./capabilities.js";
import { type BudgetState, decide, toolDisabledReason } from "./policy.js";
import { redact, redactString } from "./redact.js";
import { assessCandidate, type Candidate, explainChoice, planRoute, type RoutePlan } from "./routing.js";
import type { Storage } from "./storage.js";
import type { BudgetSettings, CallResult, ProviderAdapter, ProviderConfig, RoutingSettings, RoutingStrategy, ToolInfo } from "./types.js";

export interface RegisteredProvider {
  config: ProviderConfig;
  adapter: ProviderAdapter;
}

export interface SearchHit {
  id: string;
  provider: string;
  name: string;
  title?: string;
  description: string;
  billing: string;
  billingSource: string;
  priceUsd: number | null;
  priceSource: string;
  priceModel?: string;
  /** False when the user switched this tool off (only returned with includeDisabled). */
  enabled: boolean;
  disabledReason?: string;
}

export interface RouterOptions {
  registry?: CapabilityRegistry;
  routing?: RoutingSettings;
  budget?: BudgetSettings;
}

export interface CapabilityComparison {
  capability: string;
  title: string;
  sideEffect: boolean;
  safeRetry: boolean;
  cacheable: boolean;
  /** False when no implementation is listed on at least two platforms (definition kept, nothing is called). */
  routable: boolean;
  unroutableReason?: string;
  strategy: RoutingStrategy;
  candidates: Candidate[];
  /** Tool ids in the order they would be tried. */
  order: string[];
  budget: BudgetView;
}

export interface BudgetView {
  maxPerCallUsd: number | null;
  maxTotalUsd: number | null;
  window: "day" | "month" | "all";
  spentUsd: number;
  remainingUsd: number | null;
}

export interface AttemptRecord {
  attempt: number;
  toolId: string;
  implementation: string;
  ok: boolean;
  state?: string;
  error?: string;
  costUsd?: number | null;
  providerCallId?: string;
  /** Why the router moved on (or stopped) after this attempt. */
  next?: string;
}

export interface RouteInfo {
  capability: string;
  strategy: RoutingStrategy;
  requestId: string;
  chosen?: { provider: string; tool: string; toolId: string; implementation: string; priceUsd: number | null; priceSource: string };
  reason: string;
  attempts: AttemptRecord[];
  /** False if the provider answer could not be mapped to the standard output (raw text returned). */
  mapped?: boolean;
  candidates: Array<Pick<Candidate, "toolId" | "implementation" | "status" | "priceUsd" | "priceSource" | "rank">>;
}

export type RoutedCallResult = CallResult & {
  blocked?: boolean;
  /** Why a blocked call was refused: a PolicyCode such as "disabled_by_user", or "not_free" for free-only calls. */
  code?: string;
  replayed?: boolean;
  requestId: string;
  route?: RouteInfo;
};

const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

export function argsHash(target: string, args: unknown): string {
  return createHash("sha256").update(`${target}\n${stableJson(args)}`).digest("hex");
}

/** Start of the budget window (UTC), or undefined for "all". */
export function windowStart(w: "day" | "month" | "all", now = new Date()): string | undefined {
  if (w === "all") return undefined;
  const d = w === "day" ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) : Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  return new Date(d).toISOString();
}

function textOf(res: CallResult): string {
  return res.content.map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : "")).join("\n");
}

const REMOTE_SEARCH_TIMEOUT_MS = 8000;
const INDEX_RETRY_MS = 60_000;

export function toolId(provider: string, name: string): string {
  return `${provider}/${name}`;
}

export function parseToolId(id: string): { provider: string; name: string } {
  const i = id.indexOf("/");
  if (i <= 0 || i === id.length - 1) throw new Error(`Invalid tool id "${id}". Expected "<provider>/<tool>", as returned by search_tools.`);
  return { provider: id.slice(0, i), name: id.slice(i + 1) };
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

function shorten(s: string, n = 240): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}

/**
 * The router: indexes tools, searches across providers, applies the spending policy and logs calls.
 * Adapters are injected; the router never constructs them.
 */
export class Router {
  private readonly providers = new Map<string, RegisteredProvider>();
  private readonly ajv = new Ajv({ allErrors: true, strict: false, coerceTypes: true });
  private indexing: Promise<unknown> | null = null;
  /** Providers whose listTools failed recently: skip re-trying on every search. */
  private readonly indexFailures = new Map<string, { at: number; error: string }>();
  readonly registry: CapabilityRegistry;
  private readonly routing: RoutingSettings;
  private readonly budget: BudgetSettings;

  constructor(
    readonly storage: Storage,
    providers: RegisteredProvider[],
    private readonly log: (msg: string) => void = () => {},
    opts: RouterOptions = {},
  ) {
    for (const p of providers) if (p.config.enabled) this.providers.set(p.config.id, p);
    this.registry = opts.registry ?? new CapabilityRegistry();
    this.routing = opts.routing ?? {};
    this.budget = opts.budget ?? {};
  }

  get defaultStrategy(): RoutingStrategy {
    return this.routing.strategy ?? "free-first";
  }

  get providerIds(): string[] {
    return [...this.providers.keys()];
  }

  private get(id: string): RegisteredProvider {
    const p = this.providers.get(id);
    if (!p) throw new Error(`Unknown or disabled provider "${id}". Call list_providers to see what is configured.`);
    return p;
  }

  /** Re-list tools for providers that support listTools and store them in the index. */
  async refreshIndex(only?: string): Promise<Record<string, { ok: boolean; count?: number; error?: string }>> {
    const out: Record<string, { ok: boolean; count?: number; error?: string }> = {};
    await Promise.all(
      [...this.providers.values()]
        .filter((p) => (!only || p.config.id === only) && p.adapter.capabilities().methods.includes("listTools"))
        .map(async (p) => {
          try {
            const tools = await p.adapter.listTools!();
            this.storage.replaceProviderTools(p.config.id, tools);
            this.indexFailures.delete(p.config.id);
            out[p.config.id] = { ok: true, count: tools.length };
          } catch (e) {
            const error = redactString((e as Error).message);
            this.log(`index ${p.config.id} failed: ${error}`);
            this.indexFailures.set(p.config.id, { at: Date.now(), error });
            out[p.config.id] = { ok: false, error };
          }
        }),
    );
    return out;
  }

  /** Index providers that have nothing indexed yet (first search after startup). */
  async ensureIndexed(): Promise<void> {
    const missing = [...this.providers.values()].filter(
      (p) =>
        p.adapter.capabilities().methods.includes("listTools") &&
        this.storage.countTools(p.config.id) === 0 &&
        !(Date.now() - (this.indexFailures.get(p.config.id)?.at ?? -Infinity) < INDEX_RETRY_MS),
    );
    if (missing.length === 0) return;
    this.indexing ??= Promise.all(missing.map((p) => this.refreshIndex(p.config.id))).finally(() => (this.indexing = null));
    await this.indexing;
  }

  private hit(provider: string, t: ToolInfo, cfg: ProviderConfig): SearchHit {
    const billing = cfg.billing ?? t.billing.value ?? "unknown";
    const off = toolDisabledReason(cfg, t.name);
    return {
      id: toolId(provider, t.name),
      provider,
      name: t.name,
      title: t.title,
      description: shorten(t.description),
      billing,
      billingSource: cfg.billing ? "manual" : t.billing.source,
      priceUsd: t.price.value?.usd ?? null,
      priceSource: t.price.source,
      priceModel: t.price.value?.model,
      enabled: !off,
      ...(off ? { disabledReason: off } : {}),
    };
  }

  /**
   * Search tools. Tools the user switched off are left out (agents never see them) unless
   * `includeDisabled` is set, as the desktop app does to show them with `enabled: false`.
   */
  async search(
    query: string,
    opts: { limit?: number; provider?: string; includeDisabled?: boolean } = {},
  ): Promise<{ hits: SearchHit[]; errors: Record<string, string> }> {
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
    const targets = opts.provider ? [this.get(opts.provider)] : [...this.providers.values()];
    await this.ensureIndexed();

    const errors: Record<string, string> = {};
    for (const p of targets) {
      const f = this.indexFailures.get(p.config.id);
      if (f) errors[p.config.id] = `tool list unavailable: ${f.error}`;
    }
    const remote = targets.filter((p) => p.adapter.capabilities().methods.includes("searchTools"));
    const remoteHits: SearchHit[] = [];
    await Promise.all(
      remote.map(async (p) => {
        try {
          const tools = await withTimeout(p.adapter.searchTools!(query, limit), REMOTE_SEARCH_TIMEOUT_MS, `${p.config.id} search`);
          this.storage.upsertTools(p.config.id, tools);
          for (const t of tools) remoteHits.push(this.hit(p.config.id, t, p.config));
        } catch (e) {
          errors[p.config.id] = redactString((e as Error).message);
        }
      }),
    );

    // Ask the local index for extra rows so switched-off tools don't shrink the result list.
    const hasRules = targets.some((p) => p.config.toolPolicy && p.config.toolPolicy.mode !== "all");
    const local = this.storage
      .search(query, { limit: hasRules && !opts.includeDisabled ? Math.min(limit * 4, 200) : limit, providers: targets.map((p) => p.config.id) })
      .map((r) => this.hit(r.provider, r.tool, this.get(r.provider).config));
    const keep = (h: SearchHit) => opts.includeDisabled || h.enabled;
    const lists = [local.filter(keep), remoteHits.filter(keep)];

    // Interleave local and remote so one big catalog can't crowd out everything else.
    const seen = new Set<string>();
    const hits: SearchHit[] = [];
    const longest = Math.max(lists[0].length, lists[1].length);
    for (let i = 0; hits.length < limit && i < longest; i++) {
      for (const list of lists) {
        const h = list[i];
        if (h && !seen.has(h.id) && hits.length < limit) {
          seen.add(h.id);
          hits.push(h);
        }
      }
    }
    return { hits, errors };
  }

  /** Full tool definition. Prefers a fresh describe from the provider (price may change). */
  async describe(id: string): Promise<{ provider: ProviderConfig; tool: ToolInfo }> {
    const { provider, name } = parseToolId(id);
    const p = this.get(provider);
    let tool: ToolInfo | null = null;
    if (p.adapter.capabilities().methods.includes("describeTool")) {
      tool = await p.adapter.describeTool!(name);
      if (tool) this.storage.upsertTools(provider, [tool]);
    }
    if (!tool) {
      await this.ensureIndexed();
      tool = this.storage.getTool(provider, name);
    }
    if (!tool) throw new Error(`Tool "${id}" not found. Use search_tools to find valid ids.`);
    return { provider: p.config, tool };
  }

  // ---- budget

  budgetView(): BudgetView {
    const window = this.budget.window ?? "month";
    const spentUsd = this.storage.spentUsd(windowStart(window));
    const max = this.budget.maxTotalUsd ?? null;
    return {
      maxPerCallUsd: this.budget.maxPerCallUsd ?? null,
      maxTotalUsd: max,
      window,
      spentUsd: Number(spentUsd.toFixed(6)),
      remainingUsd: max == null ? null : Number((max - spentUsd).toFixed(6)),
    };
  }

  private budgetState(): BudgetState {
    const v = this.budgetView();
    return { maxPerCallUsd: v.maxPerCallUsd ?? undefined, remainingUsd: v.remainingUsd ?? undefined };
  }

  /** Cost to record: what the provider reported, else the listed price for calls that ran or may have run. */
  private costToLog(res: CallResult, price: { billing: string; usd: number | null }): { costUsd: number | null; costSource?: string } {
    if (res.costUsd?.value != null) return { costUsd: res.costUsd.value, costSource: res.costUsd.source };
    if (price.billing === "free" || price.usd == null) return { costUsd: null };
    if (res.ok || (res.state ?? "unknown") === "unknown") return { costUsd: price.usd, costSource: "local-estimate" };
    return { costUsd: null };
  }

  // ---- request ids (idempotency)

  /**
   * Claim `requestId` for `target`+`args`. Returns a replay/refusal result if the id was used before,
   * or the next attempt number to use.
   */
  private claimRequest(requestId: string, target: string, args: unknown): { replay: RoutedCallResult } | { attempt: number } {
    if (!REQUEST_ID_RE.test(requestId)) {
      const msg = `Invalid request_id "${requestId}": use 1-128 characters from A-Z a-z 0-9 . _ : -`;
      return { replay: { ok: false, blocked: true, error: msg, requestId, content: [{ type: "text", text: msg }] } };
    }
    const hash = argsHash(target, args);
    if (this.storage.startRequest(requestId, target, hash)) return { attempt: 1 };
    const row = this.storage.getRequest(requestId)!;
    const refuse = (msg: string): { replay: RoutedCallResult } => ({ replay: { ok: false, blocked: true, error: msg, requestId, content: [{ type: "text", text: msg }] } });
    if (row.target !== target || row.args_hash !== hash) return refuse(`request_id "${requestId}" was already used with different arguments. Use a new request_id.`);
    if (row.status === "ok") {
      const prev = JSON.parse(row.result ?? "{}") as RoutedCallResult;
      return { replay: { ...prev, requestId, replayed: true } };
    }
    if (row.status === "running")
      return refuse(`request_id "${requestId}" is already in progress (or was interrupted). Nothing was re-sent, to avoid paying twice. Check the provider for the earlier call, or use a new request_id.`);
    if (row.status === "unknown")
      return refuse(
        `request_id "${requestId}" ended in an unknown state on a call that may have run upstream. Not re-sent, to avoid a double charge or a repeated side effect. Reconcile with the provider (see the earlier providerCallId), then use a new request_id.`,
      );
    this.storage.reopenRequest(requestId);
    return { attempt: row.attempts + 1 };
  }

  // ---- native calls

  /**
   * Call one tool. `freeOnly` (the desktop app's trial run) refuses anything whose effective billing is not
   * "free", even if paid calls are authorized, so it can never cost money.
   */
  async call(id: string, args: Record<string, unknown>, opts: { requestId?: string; freeOnly?: boolean } = {}): Promise<RoutedCallResult> {
    const started = Date.now();
    const { provider, name } = parseToolId(id);
    const p = this.get(provider);
    const requestId = opts.requestId ?? randomUUID();
    // Switched-off tools are refused before anything is fetched or sent.
    const off = toolDisabledReason(p.config, name);
    if (off) {
      this.storage.logCall({ provider, tool: name, status: "blocked", reason: off, args, requestId, code: "disabled_by_user" });
      this.log(`blocked ${id}: disabled by user`);
      return { ok: false, blocked: true, code: "disabled_by_user", requestId, error: off, content: [{ type: "text", text: off }] };
    }
    if (!p.adapter.capabilities().methods.includes("callTool")) {
      return { ok: false, requestId, content: [{ type: "text", text: `Provider "${provider}" does not support calling tools.` }] };
    }
    const { tool } = await this.describe(id);
    const decision = decide(p.config, tool, this.budgetState());
    if (!decision.allowed) {
      this.storage.logCall({ provider, tool: name, status: "blocked", reason: decision.reason, args, requestId, code: decision.code });
      this.log(`blocked ${id}: ${decision.reason}`);
      return { ok: false, blocked: true, code: decision.code, requestId, error: decision.reason, content: [{ type: "text", text: decision.reason }] };
    }
    if (opts.freeOnly && decision.billing !== "free") {
      const reason = `Blocked: ${id} is not a free tool (billing: ${decision.billing}). Free-only calls never run paid or unknown-price tools.`;
      this.storage.logCall({ provider, tool: name, status: "blocked", reason, args, requestId, code: "not_free" });
      this.log(`blocked ${id}: not free`);
      return { ok: false, blocked: true, code: "not_free", requestId, error: reason, content: [{ type: "text", text: reason }] };
    }

    const validationError = this.validate(tool, args);
    if (validationError) {
      this.storage.logCall({ provider, tool: name, status: "error", reason: validationError, args, requestId });
      return { ok: false, requestId, error: validationError, content: [{ type: "text", text: validationError }] };
    }

    const claim = this.claimRequest(requestId, id, args);
    if ("replay" in claim) return claim.replay;
    const attempt = claim.attempt;
    const price = { billing: decision.billing, usd: tool.price.value?.usd ?? null };
    let res: CallResult;
    try {
      res = await p.adapter.callTool!(name, args, { maxCostUsd: decision.maxCostUsd, idempotencyKey: `as-${requestId}-${attempt}` });
    } catch (e) {
      const msg = redactString((e as Error).message);
      res = { ok: false, error: msg, state: "unknown", content: [{ type: "text", text: `Call failed: ${msg}` }] };
    }
    this.storage.logCall({
      provider,
      tool: name,
      status: res.ok ? "ok" : "error",
      reason: res.error,
      ...this.costToLog(res, price),
      durationMs: Date.now() - started,
      args,
      requestId,
      attempt,
    });
    this.log(`call ${id} ${res.ok ? "ok" : "error"} ${Date.now() - started}ms`);
    const out: RoutedCallResult = { ...res, requestId };
    this.storage.finishRequest(requestId, res.ok ? "ok" : (res.state ?? "unknown") === "not_sent" || res.state === "failed" ? "failed" : "unknown", attempt, out);
    return out;
  }

  // ---- standard capabilities

  private async lookupTool(p: RegisteredProvider, name: string): Promise<{ info: ToolInfo | null; error?: string }> {
    try {
      const { tool } = await withTimeout(this.describe(toolId(p.config.id, name)), REMOTE_SEARCH_TIMEOUT_MS, `${p.config.id} describe`);
      return { info: tool };
    } catch (e) {
      return { info: null, error: redactString((e as Error).message) };
    }
  }

  private requireCapability(id: string): Capability {
    const cap = this.registry.get(id);
    if (!cap) throw new Error(`Unknown capability "${id}". Known: ${this.registry.list().map((c) => c.id).join(", ") || "(none)"}.`);
    return cap;
  }

  /** Price comparison for one capability across every configured provider (no calls are made). */
  async compare(capabilityId: string, opts: { strategy?: RoutingStrategy; providers?: string[] } = {}): Promise<CapabilityComparison & { plan: RoutePlan }> {
    const cap = this.requireCapability(capabilityId);
    const unroutable = unroutableReason(cap);
    const budget = this.budgetState();
    const jobs: Array<Promise<Candidate>> = [];
    for (const impl of cap.implementations) {
      for (const p of this.providers.values()) {
        const binding = impl.providers[p.config.kind];
        if (!binding) continue;
        jobs.push(
          this.lookupTool(p, binding.tool).then(({ info, error }) =>
            assessCandidate({
              capability: cap.id,
              implementation: impl.id,
              provider: p.config,
              tool: binding.tool,
              verification: binding.verification,
              info,
              infoError: error,
              hasKey: p.adapter.hasCredentials ? p.adapter.hasCredentials() : true,
              budget,
              platforms: platformsOf(impl).length,
            }),
          ),
        );
      }
    }
    const cands = await Promise.all(jobs);
    const strategy = opts.strategy ?? this.defaultStrategy;
    const plan = planRoute(cands, {
      strategy,
      providerOrder: this.routing.providerOrder ?? [],
      configOrder: this.providerIds,
      manualProviders: opts.providers,
    });
    return {
      capability: cap.id,
      title: cap.title,
      sideEffect: cap.sideEffect,
      safeRetry: cap.safeRetry,
      cacheable: cap.cacheable,
      routable: unroutable === null,
      ...(unroutable ? { unroutableReason: unroutable } : {}),
      strategy,
      candidates: plan.all,
      order: plan.order.map((c) => c.toolId),
      budget: this.budgetView(),
      plan,
    };
  }

  /** Call a standard capability: pick providers by strategy, map input/output, fail over for read-only capabilities. */
  async callCapability(
    capabilityId: string,
    input: Record<string, unknown>,
    opts: { strategy?: RoutingStrategy; providers?: string[]; requestId?: string } = {},
  ): Promise<RoutedCallResult> {
    const cap = this.requireCapability(capabilityId);
    const requestId = opts.requestId ?? randomUUID();
    const strategy = opts.strategy ?? this.defaultStrategy;
    const fail = (msg: string, extra: Partial<RoutedCallResult> = {}): RoutedCallResult => ({ ok: false, error: msg, requestId, content: [{ type: "text", text: msg }], ...extra });

    const inputError = checkSchema(cap.input, input, `Invalid input for ${cap.id}`);
    if (inputError) return fail(inputError);
    const unroutable = unroutableReason(cap);
    if (unroutable) return fail(`Capability ${cap.id} is not routable right now: ${unroutable}.`, { blocked: true });

    const claim = this.claimRequest(requestId, `capability:${cap.id}`, input);
    if ("replay" in claim) return claim.replay;
    let attempt = claim.attempt;

    const cmp = await this.compare(cap.id, { strategy, providers: opts.providers });
    const summary = cmp.candidates.map((c) => ({ toolId: c.toolId, implementation: c.implementation, status: c.status, priceUsd: c.priceUsd, priceSource: c.priceSource, rank: c.rank }));
    const route: RouteInfo = { capability: cap.id, strategy, requestId, reason: "", attempts: [], candidates: summary };

    if (cmp.plan.order.length === 0) {
      const lines = cmp.candidates.map((c) => `- ${c.toolId} [${c.status}] ${c.reason}`);
      route.reason = `No callable provider for ${cap.id} under strategy ${strategy}.`;
      const msg = `${route.reason}\n${lines.join("\n") || "- no configured provider offers this capability"}`;
      for (const c of cmp.candidates) this.storage.logCall({ provider: c.provider, tool: c.tool, status: "blocked", reason: `${cap.id}: ${c.status}: ${c.reason}`, args: input, requestId, code: c.status });
      const res = fail(msg, { blocked: true, route });
      this.storage.finishRequest(requestId, "failed", attempt - 1, res);
      return res;
    }

    const maxAttempts = cap.sideEffect || !cap.safeRetry ? 1 : Math.max(1, this.routing.maxAttempts ?? 3);
    let sent = 0;
    let last: RoutedCallResult | null = null;
    for (const cand of cmp.plan.order) {
      if (sent >= maxAttempts) break;
      const p = this.get(cand.provider);
      const impl = cap.implementations.find((i) => i.id === cand.implementation)!;
      const binding = impl.providers[p.config.kind]!;
      let args = mapInput(impl, input);
      if (binding.argsEnvelope) args = { [binding.argsEnvelope]: args };

      // Budget may have moved since the plan (earlier attempts in this request).
      const info = await this.lookupTool(p, cand.tool);
      const d = info.info ? decide(p.config, info.info, this.budgetState()) : null;
      if (!d || !d.allowed) {
        route.attempts.push({ attempt, toolId: cand.toolId, implementation: impl.id, ok: false, state: "not_sent", error: d?.reason ?? info.error, next: "skipped before sending" });
        this.storage.logCall({ provider: p.config.id, tool: cand.tool, status: "blocked", reason: `${cap.id}: ${d?.reason ?? info.error}`, args, requestId, attempt, code: d?.code ?? "unavailable" });
        attempt++;
        continue;
      }

      const started = Date.now();
      sent++;
      let res: CallResult;
      try {
        res = await p.adapter.callTool!(cand.tool, args, { maxCostUsd: d.maxCostUsd, idempotencyKey: `as-${requestId}-${attempt}` });
      } catch (e) {
        const msg = redactString((e as Error).message);
        res = { ok: false, error: msg, state: "unknown", content: [{ type: "text", text: `Call failed: ${msg}` }] };
      }
      const cost = this.costToLog(res, { billing: d.billing, usd: info.info!.price.value?.usd ?? null });
      const rec: AttemptRecord = {
        attempt,
        toolId: cand.toolId,
        implementation: impl.id,
        ok: res.ok,
        state: res.ok ? undefined : (res.state ?? "unknown"),
        error: res.error,
        costUsd: cost.costUsd,
        providerCallId: res.providerCallId,
      };
      route.attempts.push(rec);
      const logAttempt = (note?: string) =>
        this.storage.logCall({
          provider: p.config.id,
          tool: cand.tool,
          status: res.ok ? "ok" : "error",
          reason: [cap.id, res.error, note].filter(Boolean).join(": "),
          ...cost,
          durationMs: Date.now() - started,
          args,
          requestId,
          attempt,
        });

      if (res.ok) {
        route.chosen = { provider: p.config.id, tool: cand.tool, toolId: cand.toolId, implementation: impl.id, priceUsd: cand.priceUsd, priceSource: cand.priceSource };
        route.reason = explainChoice(cmp.plan, cand) + (route.attempts.length > 1 ? ` Used after ${route.attempts.length - 1} earlier attempt(s) failed or were skipped.` : "");
        const raw = textOf(res);
        let content: CallResult["content"];
        try {
          const out = mapOutput(cap, impl, JSON.parse(raw), input, binding.outputRoot);
          const bad = checkSchema(cap.output, out, `${cand.toolId} output does not match ${cap.id}`);
          if (bad) throw new Error(bad);
          route.mapped = true;
          content = [{ type: "text", text: JSON.stringify(out) }];
        } catch (e) {
          // Contract drift: return what the provider said rather than a half-empty standard shape.
          route.mapped = false;
          this.log(`capability ${cap.id}: output of ${cand.toolId} not mapped: ${(e as Error).message}`);
          content = [{ type: "text", text: raw }];
        }
        const out: RoutedCallResult = { ok: true, content, costUsd: res.costUsd, providerCallId: res.providerCallId, requestId, route };
        logAttempt(cmp.plan.order[0] === cand ? undefined : "used after failover");
        this.storage.finishRequest(requestId, "ok", attempt, out);
        this.log(`capability ${cap.id} -> ${cand.toolId} ok (request ${requestId})`);
        return out;
      }

      const state = res.state ?? "unknown";
      last = { ...res, requestId, route };
      if (state === "not_sent") {
        rec.next = "not sent upstream; trying the next candidate";
        sent--; // nothing ran, does not count against maxAttempts
      } else if (cap.sideEffect || !cap.safeRetry) {
        rec.next = `stopped: ${cap.id} has side effects and the call state is ${state}; no automatic failover`;
        route.reason = rec.next;
        logAttempt(rec.next);
        this.storage.finishRequest(requestId, "unknown", attempt, last);
        this.log(`capability ${cap.id}: ${rec.next} (request ${requestId})`);
        return { ...last, error: `${res.error ?? "call failed"}; ${rec.next}. Reconcile with the provider (call id ${res.providerCallId ?? "n/a"}) before retrying.` };
      } else if (res.noFailover) {
        rec.next = "stopped: provider said not to retry elsewhere";
        route.reason = rec.next;
      } else {
        rec.next = "read-only capability: failing over to the next candidate";
        this.log(`failover ${cap.id}: ${cand.toolId} ${state} (${res.error ?? ""}) (request ${requestId})`);
      }
      logAttempt(rec.next.startsWith("read-only") ? `failover (state ${state})` : rec.next);
      if (rec.next.startsWith("stopped")) break;
      attempt++;
    }
    if (!route.reason) route.reason = `All ${route.attempts.length} attempt(s) failed or were skipped (max ${maxAttempts} sent).`;
    const res = last ? { ...last, ok: false } : fail(route.reason, { blocked: true });
    const final: RoutedCallResult = { ...res, requestId, route, error: `${route.reason}${last?.error ? ` Last error: ${last.error}` : ""}` };
    const anyUnknown = route.attempts.some((a) => a.state === "unknown");
    this.storage.finishRequest(requestId, anyUnknown && cap.sideEffect ? "unknown" : "failed", route.attempts.at(-1)?.attempt ?? claim.attempt - 1, final);
    return final;
  }

  private validate(tool: ToolInfo, args: Record<string, unknown>): string | null {
    let validateFn;
    try {
      validateFn = this.ajv.compile(tool.inputSchema);
    } catch {
      return null; // Provider schema we can't compile: let the provider validate.
    }
    if (validateFn(args)) return null;
    const msgs = (validateFn.errors ?? []).map((e) => `${e.instancePath || "(root)"} ${e.message}`).join("; ");
    return `Invalid arguments for ${tool.name}: ${msgs}`;
  }

  listProviders(): Array<Record<string, unknown>> {
    return [...this.providers.values()].map(({ config, adapter }) => {
      const caps = adapter.capabilities();
      return redact({
        id: config.id,
        name: config.name,
        kind: config.kind,
        methods: caps.methods,
        billing: config.billing ?? caps.defaultBilling.value,
        billingSource: config.billing ? "manual" : caps.defaultBilling.source,
        paidCallsAllowed: config.authorization.allowPaid,
        maxCostPerCallUsd: config.authorization.maxCostPerCallUsd ?? null,
        indexedTools: this.storage.countTools(config.id),
        search: caps.methods.includes("searchTools") ? "remote catalog search" : "local index",
      }) as Record<string, unknown>;
    });
  }

  async close(): Promise<void> {
    await Promise.all([...this.providers.values()].map((p) => p.adapter.close?.().catch(() => {})));
  }
}
