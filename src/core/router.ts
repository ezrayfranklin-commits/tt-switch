import { Ajv } from "ajv";
import { decide } from "./policy.js";
import { redact, redactString } from "./redact.js";
import type { Storage } from "./storage.js";
import type { CallResult, ProviderAdapter, ProviderConfig, ToolInfo } from "./types.js";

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

  constructor(
    readonly storage: Storage,
    providers: RegisteredProvider[],
    private readonly log: (msg: string) => void = () => {},
  ) {
    for (const p of providers) if (p.config.enabled) this.providers.set(p.config.id, p);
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
    };
  }

  async search(query: string, opts: { limit?: number; provider?: string } = {}): Promise<{ hits: SearchHit[]; errors: Record<string, string> }> {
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

    const local = this.storage
      .search(query, { limit, providers: targets.map((p) => p.config.id) })
      .map((r) => this.hit(r.provider, r.tool, this.get(r.provider).config));

    // Interleave local and remote so one big catalog can't crowd out everything else.
    const seen = new Set<string>();
    const hits: SearchHit[] = [];
    const lists = [local, remoteHits];
    const longest = Math.max(local.length, remoteHits.length);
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

  async call(id: string, args: Record<string, unknown>): Promise<CallResult & { blocked?: boolean }> {
    const started = Date.now();
    const { provider, name } = parseToolId(id);
    const p = this.get(provider);
    if (!p.adapter.capabilities().methods.includes("callTool")) {
      return { ok: false, content: [{ type: "text", text: `Provider "${provider}" does not support calling tools.` }] };
    }
    const { tool } = await this.describe(id);
    const decision = decide(p.config, tool);
    if (!decision.allowed) {
      this.storage.logCall({ provider, tool: name, status: "blocked", reason: decision.reason, args });
      this.log(`blocked ${id}: ${decision.reason}`);
      return { ok: false, blocked: true, error: decision.reason, content: [{ type: "text", text: decision.reason }] };
    }

    const validationError = this.validate(tool, args);
    if (validationError) {
      this.storage.logCall({ provider, tool: name, status: "error", reason: validationError, args });
      return { ok: false, error: validationError, content: [{ type: "text", text: validationError }] };
    }

    try {
      const res = await p.adapter.callTool!(name, args, { maxCostUsd: decision.maxCostUsd });
      this.storage.logCall({
        provider,
        tool: name,
        status: res.ok ? "ok" : "error",
        reason: res.error,
        costUsd: res.costUsd?.value ?? null,
        costSource: res.costUsd?.source,
        durationMs: Date.now() - started,
        args,
      });
      this.log(`call ${id} ${res.ok ? "ok" : "error"} ${Date.now() - started}ms`);
      return res;
    } catch (e) {
      const msg = redactString((e as Error).message);
      this.storage.logCall({ provider, tool: name, status: "error", reason: msg, durationMs: Date.now() - started, args });
      return { ok: false, error: msg, content: [{ type: "text", text: `Call failed: ${msg}` }] };
    }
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
