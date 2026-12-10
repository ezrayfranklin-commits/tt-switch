import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Capability, CapabilityRegistry, unroutableReason } from "../../src/core/capabilities.js";
import { decide } from "../../src/core/policy.js";
import { Router, type RouterOptions } from "../../src/core/router.js";
import { assessCandidate, type Candidate, planRoute } from "../../src/core/routing.js";
import { Storage } from "../../src/core/storage.js";
import type { CallOptions, CallResult, ProviderAdapter, ProviderCapabilities, ProviderConfig, ToolInfo, ValueSource } from "../../src/core/types.js";

// ---------- fakes

type Reply = Partial<CallResult> & { ok: boolean };

/** Scriptable provider: fixed catalog, queued replies, records every call. */
class FakeProvider implements ProviderAdapter {
  calls: Array<{ name: string; args: Record<string, unknown>; opts: CallOptions }> = [];
  replies: Reply[] = [];
  constructor(
    readonly id: string,
    readonly kind: string,
    private readonly tools: ToolInfo[],
    private readonly key = true,
  ) {}
  capabilities(): ProviderCapabilities {
    return { methods: ["listTools", "describeTool", "callTool"], defaultBilling: { value: "unknown", source: "unknown" } };
  }
  async listTools() {
    return this.tools;
  }
  async describeTool(name: string) {
    return this.tools.find((t) => t.name === name) ?? null;
  }
  hasCredentials() {
    return this.key;
  }
  async callTool(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult> {
    this.calls.push({ name, args, opts });
    const r = this.replies.shift() ?? { ok: true };
    return {
      content: [{ type: "text", text: JSON.stringify({ items: [{ t: `${this.id}:${String(args.q ?? args.text)}` }] }) }],
      ...r,
    } as CallResult;
  }
}

function tool(name: string, billing: "free" | "paid" | "unknown", usd: number | null, source: ValueSource = "official-live"): ToolInfo {
  return {
    name,
    description: name,
    inputSchema: { type: "object" },
    tags: [],
    billing: { value: billing, source: billing === "unknown" ? "unknown" : source },
    price: usd == null ? { value: billing === "free" ? { usd: 0 } : null, source: billing === "free" ? source : "unknown" } : { value: { usd }, source },
  };
}

function cap(id: string, sideEffect: boolean, impls: Array<{ id: string; kinds: Record<string, string> }>): Capability {
  return {
    id,
    version: 1,
    title: id,
    description: `${id} test capability`,
    keywords: [id],
    sideEffect,
    safeRetry: !sideEffect,
    cacheable: !sideEffect,
    input: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
    output: { type: "object", properties: { hits: { type: "array" } }, required: ["hits"] },
    implementations: impls.map((i) => ({
      id: i.id,
      upstream: `GET https://example.test/${i.id}`,
      params: { query: "q" },
      output: { hits: { from: "items", each: { title: "t" } } },
      providers: Object.fromEntries(Object.entries(i.kinds).map(([k, t]) => [k, { tool: t, verification: "contract" as const, evidence: "test" }])),
    })),
  };
}

const SEARCH = cap("test.search", false, [
  { id: "up-a", kinds: { ka: "a.search", kb: "b.search", kc: "c.search", kd: "d.search" } },
]);
const SEND = cap("test.send", true, [{ id: "up-s", kinds: { ka: "a.send", kb: "b.send" } }]);

function pcfg(id: string, kind: string, over: Partial<ProviderConfig> = {}): ProviderConfig {
  return { id, name: id, kind, enabled: true, authorization: { allowPaid: true, maxCostPerCallUsd: 0.05 }, createdAt: "", ...over };
}

let dir: string;
let storage: Storage;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "as-routing-"));
  storage = new Storage(path.join(dir, "db.sqlite"));
});
afterEach(() => {
  storage.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * Four providers offering the same upstream:
 *  A paid $0.004 · B free · C paid $0.001 · D paid, price unknown
 */
function setup(opts: RouterOptions & { cfg?: Partial<Record<"a" | "b" | "c" | "d", Partial<ProviderConfig>>>; keys?: Partial<Record<string, boolean>> } = {}) {
  const A = new FakeProvider("A", "ka", [tool("a.search", "paid", 0.004), tool("a.send", "paid", 0.004)], opts.keys?.A ?? true);
  const B = new FakeProvider("B", "kb", [tool("b.search", "free", null), tool("b.send", "paid", 0.002)], opts.keys?.B ?? true);
  const C = new FakeProvider("C", "kc", [tool("c.search", "paid", 0.001, "local-estimate")], opts.keys?.C ?? true);
  const D = new FakeProvider("D", "kd", [tool("d.search", "paid", null)], opts.keys?.D ?? true);
  const router = new Router(
    storage,
    [
      { config: pcfg("A", "ka", opts.cfg?.a), adapter: A },
      { config: pcfg("B", "kb", opts.cfg?.b), adapter: B },
      { config: pcfg("C", "kc", opts.cfg?.c), adapter: C },
      { config: pcfg("D", "kd", opts.cfg?.d), adapter: D },
    ],
    () => {},
    { registry: opts.registry ?? new CapabilityRegistry([SEARCH, SEND]), routing: opts.routing, budget: opts.budget },
  );
  return { router, A, B, C, D };
}

const statusOf = (cands: Candidate[]) => Object.fromEntries(cands.map((c) => [c.provider, c.status]));

// ---------- strategies

describe("routing strategies (deterministic)", () => {
  it("compare lists every provider with price, source and status; unknown price is not callable", async () => {
    const { router } = setup();
    const c = await router.compare("test.search");
    expect(c.candidates).toHaveLength(4);
    const d = c.candidates.find((x) => x.provider === "D")!;
    expect(d.status).toBe("price_unknown");
    expect(d.priceUsd).toBeNull();
    expect(d.priceSource).toBe("unknown");
    expect(c.candidates.find((x) => x.provider === "C")!.priceSource).toBe("local-estimate");
  });

  it("Free Only keeps only free tools", async () => {
    const { router } = setup();
    const c = await router.compare("test.search", { strategy: "free-only" });
    expect(c.order).toEqual(["B/b.search"]);
    expect(statusOf(c.candidates)).toMatchObject({ A: "excluded_by_strategy", C: "excluded_by_strategy", D: "price_unknown" });
  });

  it("Free First puts free first, then paid by price low to high (same order as Lowest Cost)", async () => {
    const { router } = setup();
    const c = await router.compare("test.search", { strategy: "free-first" });
    expect(c.order).toEqual(["B/b.search", "C/c.search", "A/a.search"]);
    expect(statusOf(c.candidates).D).toBe("price_unknown");
  });

  it("Free First paid fallback ignores provider preference when prices differ", async () => {
    const { router } = setup({ routing: { providerOrder: ["A", "C"] } });
    expect((await router.compare("test.search", { strategy: "free-first" })).order).toEqual(["B/b.search", "C/c.search", "A/a.search"]);
  });

  it("Free First paid fallback breaks equal prices by provider preference", () => {
    const mk = (provider: string, billing: "free" | "paid", usd: number | null): Candidate => ({
      capability: "x",
      implementation: "i",
      provider,
      providerKind: provider,
      tool: "t",
      toolId: `${provider}/t`,
      verification: "contract",
      billing,
      priceUsd: usd,
      priceSource: "official-live",
      hasKey: true,
      status: "callable",
      reason: "",
    });
    const cands = [mk("P", "paid", 0.002), mk("Q", "paid", 0.002), mk("R", "paid", 0.001), mk("F", "free", 0), mk("U", "paid", null)];
    const plan = planRoute(cands, { strategy: "free-first", providerOrder: ["Q", "P"], configOrder: ["P", "Q", "R", "F", "U"] });
    expect(plan.order.map((c) => c.toolId)).toEqual(["F/t", "R/t", "Q/t", "P/t"]);
    expect(plan.all.find((c) => c.provider === "U")!.status).toBe("price_unknown");
    const lc = planRoute(cands, { strategy: "lowest-cost", providerOrder: ["Q", "P"], configOrder: ["P", "Q", "R", "F", "U"] });
    expect(lc.order.map((c) => c.toolId)).toEqual(["F/t", "R/t", "Q/t", "P/t"]);
  });

  it("Free First with no free provider calls the cheapest paid one and says so", async () => {
    const { router, A, C } = setup({ keys: { B: false } });
    const res = await router.callCapability("test.search", { query: "q" }, { strategy: "free-first" });
    expect(res.ok).toBe(true);
    expect(res.route!.chosen!.toolId).toBe("C/c.search");
    expect(res.route!.reason).toMatch(/cheapest paid provider/);
    expect(C.calls).toHaveLength(1);
    expect(A.calls).toHaveLength(0);
  });

  it("Lowest Cost sorts by known price ascending", async () => {
    const { router } = setup();
    expect((await router.compare("test.search", { strategy: "lowest-cost" })).order).toEqual(["B/b.search", "C/c.search", "A/a.search"]);
  });

  it("Manual uses exactly the given providers in the given order", async () => {
    const { router } = setup();
    const c = await router.compare("test.search", { strategy: "manual", providers: ["A", "C"] });
    expect(c.order).toEqual(["A/a.search", "C/c.search"]);
    expect(statusOf(c.candidates).B).toBe("excluded_by_strategy");
  });

  it("Manual without providers falls back to routing.providerOrder", async () => {
    const { router } = setup({ routing: { providerOrder: ["C"] } });
    expect((await router.compare("test.search", { strategy: "manual" })).order).toEqual(["C/c.search"]);
  });

  it("same inputs always give the same order; equal prices broken by provider preference, then price source, then id", () => {
    const mk = (provider: string, usd: number, source: ValueSource): Candidate => ({
      capability: "x",
      implementation: "i",
      provider,
      providerKind: provider,
      tool: "t",
      toolId: `${provider}/t`,
      verification: "contract",
      billing: "paid",
      priceUsd: usd,
      priceSource: source,
      hasKey: true,
      status: "callable",
      reason: "",
    });
    const cands = [mk("Z", 0.002, "local-estimate"), mk("Y", 0.002, "manual"), mk("X", 0.002, "official-live"), mk("W", 0.002, "official-live")];
    const o = { strategy: "lowest-cost" as const, providerOrder: ["Y"], configOrder: ["Z", "Y", "X", "W"] };
    const first = planRoute(cands, o).order.map((c) => c.toolId);
    expect(first).toEqual(["Y/t", "Z/t", "X/t", "W/t"]);
    // Same provider preference: price source decides, then tool id.
    const same = [mk("Z", 0.002, "local-estimate"), mk("Z", 0.002, "official-live")].map((c, i) => ({ ...c, toolId: `Z/t${i}` }));
    expect(planRoute(same, o).order.map((c) => c.toolId)).toEqual(["Z/t1", "Z/t0"]);
    for (let i = 0; i < 5; i++) expect(planRoute([...cands].reverse(), o).order.map((c) => c.toolId)).toEqual(first);
  });

  it("a provider without a key is never called but is shown as needs_key (需要 Key)", async () => {
    const { router, B } = setup({ keys: { B: false } });
    const c = await router.compare("test.search", { strategy: "free-first" });
    const b = c.candidates.find((x) => x.provider === "B")!;
    expect(b.status).toBe("needs_key");
    expect(b.billing).toBe("free");
    expect(c.order).toEqual(["C/c.search", "A/a.search"]);
    const res = await router.callCapability("test.search", { query: "q" }, { strategy: "free-only" });
    expect(res.ok).toBe(false);
    expect(res.blocked).toBe(true);
    expect(res.error).toMatch(/needs_key/);
    expect(B.calls).toHaveLength(0);
  });

  it("an implementation listed on only one platform is compared but never routed", async () => {
    const one = cap("test.one", false, [
      { id: "two-platforms", kinds: { ka: "a.search", kc: "c.search" } },
      { id: "only-b", kinds: { kb: "b.search" } },
    ]);
    const { router, B } = setup({ registry: new CapabilityRegistry([one]) });
    const c = await router.compare("test.one", { strategy: "free-first" });
    expect(c.routable).toBe(true);
    const b = c.candidates.find((x) => x.provider === "B")!;
    expect(b.status).toBe("single_platform");
    expect(b.priceUsd).toBe(0);
    expect(c.order).toEqual(["C/c.search", "A/a.search"]);
    const res = await router.callCapability("test.one", { query: "q" }, { strategy: "free-only" });
    expect(res.blocked).toBe(true);
    expect(B.calls).toHaveLength(0);
  });

  it("a capability with no implementation on two platforms is kept but marked not routable", async () => {
    const lonely = cap("test.lonely", false, [{ id: "only-b", kinds: { kb: "b.search" } }]);
    const empty = cap("test.empty", false, []);
    const { router, B } = setup({ registry: new CapabilityRegistry([lonely, empty]) });
    expect(unroutableReason(lonely)).toMatch(/fewer than 2 platforms/);
    expect(unroutableReason(empty)).toMatch(/no implementation/);
    expect(unroutableReason(SEARCH)).toBeNull();
    const c = await router.compare("test.lonely");
    expect(c.routable).toBe(false);
    expect(c.order).toEqual([]);
    expect(c.candidates[0].status).toBe("single_platform");
    const res = await router.callCapability("test.lonely", { query: "q" });
    expect(res.ok).toBe(false);
    expect(res.blocked).toBe(true);
    expect(res.error).toMatch(/not routable/);
    expect(B.calls).toHaveLength(0);
    expect((await router.compare("test.empty")).routable).toBe(false);
  });

  it("assessCandidate flags single-platform implementations before checking keys or budget", () => {
    const c = assessCandidate({ capability: "x", implementation: "i", provider: pcfg("A", "ka"), tool: "t", verification: "contract", info: tool("t", "paid", 0.001), hasKey: false, budget: {}, platforms: 1 });
    expect(c.status).toBe("single_platform");
    expect(assessCandidate({ capability: "x", implementation: "i", provider: pcfg("A", "ka"), tool: "t", verification: "contract", info: tool("t", "paid", 0.001), hasKey: true, budget: {}, platforms: 2 }).status).toBe("callable");
  });

  it("paid providers without authorization are compared but not callable", async () => {
    const { router } = setup({ cfg: { a: { authorization: { allowPaid: false } } } });
    expect(statusOf((await router.compare("test.search")).candidates).A).toBe("paid_not_authorized");
  });

  it("marks tools the user switched off as disabled_by_user before key and price checks", () => {
    const off = { ...pcfg("A", "ka"), toolPolicy: { mode: "denylist" as const, tools: ["t"] } };
    const c = assessCandidate({ capability: "x", implementation: "i", provider: off, tool: "t", verification: "contract", info: tool("t", "paid", 0.001), hasKey: false, budget: {} });
    expect(c.status).toBe("disabled_by_user");
    expect(assessCandidate({ capability: "x", implementation: "i", provider: off, tool: "t", verification: "contract", info: null, hasKey: true, budget: {} }).status).toBe("disabled_by_user");
  });

  it("assessCandidate marks catalog misses as unavailable", () => {
    const c = assessCandidate({ capability: "x", implementation: "i", provider: pcfg("A", "ka"), tool: "t", verification: "contract", info: null, infoError: "boom", hasKey: true, budget: {} });
    expect(c.status).toBe("unavailable");
    expect(c.reason).toBe("boom");
  });
});

// ---------- capability calls

describe("callCapability", () => {
  it("maps input, calls the chosen provider, maps output and explains the choice", async () => {
    const { router, B } = setup();
    const res = await router.callCapability("test.search", { query: "cats" }, { strategy: "free-first" });
    expect(res.ok).toBe(true);
    expect(B.calls[0].args).toEqual({ q: "cats" });
    expect(JSON.parse(res.content[0].text as string)).toEqual({ hits: [{ title: "B:cats" }] });
    expect(res.route?.chosen?.toolId).toBe("B/b.search");
    expect(res.route?.reason).toMatch(/Free First: free provider available/);
    expect(B.calls[0].opts.idempotencyKey).toBe(`as-${res.requestId}-1`);
  });

  it("rejects input that does not match the capability schema without calling anyone", async () => {
    const { router, A, B, C } = setup();
    const res = await router.callCapability("test.search", { nope: 1 });
    expect(res.ok).toBe(false);
    expect(A.calls.length + B.calls.length + C.calls.length).toBe(0);
  });

  it("returns raw output with mapped=false when the provider answer does not match the mapping", async () => {
    const { router, B } = setup();
    B.replies.push({ ok: true, content: [{ type: "text", text: "not json" }] });
    const res = await router.callCapability("test.search", { query: "x" }, { strategy: "free-only" });
    expect(res.ok).toBe(true);
    expect(res.route?.mapped).toBe(false);
    expect(res.content[0].text).toBe("not json");
  });

  it("returns raw output when the mapped result breaks the output schema (contract drift)", async () => {
    const { router, B } = setup();
    B.replies.push({ ok: true, content: [{ type: "text", text: '{"renamed":[]}' }] });
    const res = await router.callCapability("test.search", { query: "x" }, { strategy: "free-only" });
    expect(res.route?.mapped).toBe(false);
    expect(res.content[0].text).toBe('{"renamed":[]}');
  });
});

// ---------- budget

describe("budget controls", () => {
  it("global per-call cap blocks paid tools above it", async () => {
    const { router, A } = setup({ budget: { maxPerCallUsd: 0.002 } });
    const c = await router.compare("test.search", { strategy: "manual", providers: ["A", "C"] });
    expect(statusOf(c.candidates)).toMatchObject({ A: "over_cap", C: "callable" });
    const res = await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["A"] });
    expect(res.blocked).toBe(true);
    expect(A.calls).toHaveLength(0);
  });

  it("smaller of provider and global per-call cap wins, and is forwarded as the ceiling", () => {
    const t = tool("p", "paid", 0.001);
    expect(decide(pcfg("A", "ka", { authorization: { allowPaid: true, maxCostPerCallUsd: 0.05 } }), t, { maxPerCallUsd: 0.003 }).maxCostUsd).toBe(0.003);
    expect(decide(pcfg("A", "ka", { authorization: { allowPaid: true, maxCostPerCallUsd: 0.002 } }), t, { maxPerCallUsd: 0.003 }).maxCostUsd).toBe(0.002);
  });

  it("total budget blocks once spending reaches it (capability and native calls)", async () => {
    const { router, C } = setup({ budget: { maxTotalUsd: 0.0025, window: "all" } });
    for (let i = 0; i < 2; i++) {
      const ok = await router.callCapability("test.search", { query: `q${i}` }, { strategy: "manual", providers: ["C"] });
      expect(ok.ok).toBe(true);
    }
    expect(router.budgetView().spentUsd).toBeCloseTo(0.002);
    const third = await router.callCapability("test.search", { query: "q3" }, { strategy: "manual", providers: ["C"] });
    expect(third.ok).toBe(false);
    expect(third.blocked).toBe(true);
    expect(third.error).toMatch(/over_budget/);
    expect(C.calls).toHaveLength(2);
    const native = await router.call("C/c.search", { q: "x" });
    expect(native.blocked).toBe(true);
    expect(native.error).toMatch(/remaining total budget/);
    // Free tools still run.
    expect((await router.callCapability("test.search", { query: "free" }, { strategy: "free-only" })).ok).toBe(true);
  });

  it("provider-reported cost is what counts against the budget", async () => {
    const { router, C } = setup({ budget: { maxTotalUsd: 1, window: "month" } });
    C.replies.push({ ok: true, costUsd: { value: 0.0007, source: "official-live" } });
    await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C"] });
    expect(router.budgetView().spentUsd).toBeCloseTo(0.0007);
  });
});

// ---------- failover

describe("failover", () => {
  it("walks the strategy order, records every attempt and logs failover rows", async () => {
    const { router, A, B, C } = setup();
    B.replies.push({ ok: false, error: "upstream 503", state: "unknown" });
    C.replies.push({ ok: false, error: "upstream 500", state: "failed" });
    const res = await router.callCapability("test.search", { query: "x" }, { strategy: "lowest-cost", requestId: "r-fo-2" });
    expect(res.ok).toBe(true);
    expect(res.route?.chosen?.toolId).toBe("A/a.search");
    expect(res.route?.attempts.map((a) => [a.toolId, a.ok])).toEqual([
      ["B/b.search", false],
      ["C/c.search", false],
      ["A/a.search", true],
    ]);
    expect(res.route?.attempts[0].next).toMatch(/failing over/);
    expect([B, C, A].map((p) => p.calls[0].opts.idempotencyKey)).toEqual(["as-r-fo-2-1", "as-r-fo-2-2", "as-r-fo-2-3"]);
    const rows = storage.recentCalls(10).filter((r) => r.request_id === "r-fo-2");
    expect(rows.filter((r) => String(r.reason).includes("failover"))).toHaveLength(3);
  });

  it("stops after routing.maxAttempts sent calls", async () => {
    const { router, A, B, C } = setup({ routing: { maxAttempts: 2 } });
    B.replies.push({ ok: false, error: "e1", state: "failed" });
    C.replies.push({ ok: false, error: "e2", state: "failed" });
    const res = await router.callCapability("test.search", { query: "x" }, { strategy: "lowest-cost" });
    expect(res.ok).toBe(false);
    expect(A.calls).toHaveLength(0);
    expect(res.error).toMatch(/max 2 sent/);
  });

  it("not_sent failures (no key, pre-check refusal) do not count as sent attempts", async () => {
    const { router, A, C } = setup({ routing: { maxAttempts: 1 } });
    C.replies.push({ ok: false, error: "refused before running", state: "not_sent" });
    const res = await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C", "A"] });
    expect(res.ok).toBe(true);
    expect(res.route?.chosen?.provider).toBe("A");
    expect(A.calls).toHaveLength(1);
  });

  it("provider noFailover (e.g. Treg 451) stops the chain", async () => {
    const { router, A, C } = setup();
    C.replies.push({ ok: false, error: "treg HTTP 451", state: "failed", noFailover: true });
    const res = await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C", "A"] });
    expect(res.ok).toBe(false);
    expect(A.calls).toHaveLength(0);
    expect(res.route?.reason).toMatch(/not to retry/);
  });

  it("side-effect capability in an unknown state never fails over", async () => {
    const { router, A, B } = setup();
    A.replies.push({ ok: false, error: "timeout", state: "unknown", providerCallId: "run_1" });
    const res = await router.callCapability("test.send", { query: "x" }, { strategy: "manual", providers: ["A", "B"], requestId: "r-se-1" });
    expect(res.ok).toBe(false);
    expect(B.calls).toHaveLength(0);
    expect(res.error).toMatch(/side effects.*no automatic failover/);
    expect(res.error).toMatch(/run_1/);
    expect(storage.getRequest("r-se-1")?.status).toBe("unknown");
    // Same request id again: not re-sent.
    const again = await router.callCapability("test.send", { query: "x" }, { strategy: "manual", providers: ["A", "B"], requestId: "r-se-1" });
    expect(again.blocked).toBe(true);
    expect(again.error).toMatch(/unknown state/);
    expect(A.calls).toHaveLength(1);
  });

  it("side-effect capability that definitely failed still does not fail over", async () => {
    const { router, A, B } = setup();
    A.replies.push({ ok: false, error: "400", state: "failed" });
    const res = await router.callCapability("test.send", { query: "x" }, { strategy: "manual", providers: ["A", "B"] });
    expect(res.ok).toBe(false);
    expect(B.calls).toHaveLength(0);
  });
});

// ---------- idempotency

describe("request ids (idempotency)", () => {
  it("replays a finished request without calling or charging again", async () => {
    const { router, C } = setup({ budget: { maxTotalUsd: 1, window: "all" } });
    const first = await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C"], requestId: "r-1" });
    const second = await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C"], requestId: "r-1" });
    expect(second.ok).toBe(true);
    expect(second.replayed).toBe(true);
    expect(second.content).toEqual(first.content);
    expect(C.calls).toHaveLength(1);
    expect(router.budgetView().spentUsd).toBeCloseTo(0.001);
  });

  it("rejects the same id with different arguments", async () => {
    const { router, C } = setup();
    await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C"], requestId: "r-2" });
    const res = await router.callCapability("test.search", { query: "y" }, { strategy: "manual", providers: ["C"], requestId: "r-2" });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/different arguments/);
    expect(C.calls).toHaveLength(1);
  });

  it("argument key order does not matter", async () => {
    const { router, A } = setup();
    await router.call("A/a.search", { q: "x", n: 1 }, { requestId: "r-3" });
    const res = await router.call("A/a.search", { n: 1, q: "x" }, { requestId: "r-3" });
    expect(res.replayed).toBe(true);
    expect(A.calls).toHaveLength(1);
  });

  it("refuses an id that is still running (or was interrupted)", async () => {
    const { router, C } = setup();
    storage.startRequest("r-4", "capability:test.search", (await import("../../src/core/router.js")).argsHash("capability:test.search", { query: "x" }));
    const res = await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C"], requestId: "r-4" });
    expect(res.error).toMatch(/already in progress/);
    expect(C.calls).toHaveLength(0);
  });

  it("a failed read-only request can be retried with the same id; attempt numbers continue", async () => {
    const { router, C } = setup();
    C.replies.push({ ok: false, error: "e", state: "failed" });
    const r1 = await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C"], requestId: "r-5" });
    expect(r1.ok).toBe(false);
    const r2 = await router.callCapability("test.search", { query: "x" }, { strategy: "manual", providers: ["C"], requestId: "r-5" });
    expect(r2.ok).toBe(true);
    expect(C.calls.map((c) => c.opts.idempotencyKey)).toEqual(["as-r-5-1", "as-r-5-2"]);
  });

  it("native call_tool forwards the idempotency key and replays", async () => {
    const { router, A } = setup();
    const r1 = await router.call("A/a.search", { q: "x" }, { requestId: "n-1" });
    expect(A.calls[0].opts.idempotencyKey).toBe("as-n-1-1");
    const r2 = await router.call("A/a.search", { q: "x" }, { requestId: "n-1" });
    expect(r2.replayed).toBe(true);
    expect(r2.content).toEqual(r1.content);
    expect(A.calls).toHaveLength(1);
  });

  it("rejects malformed request ids", async () => {
    const { router } = setup();
    const res = await router.call("A/a.search", { q: "x" }, { requestId: "bad id with spaces" });
    expect(res.blocked).toBe(true);
    expect(res.error).toMatch(/Invalid request_id/);
  });
});
