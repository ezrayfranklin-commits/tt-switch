import { afterEach, describe, expect, it } from "vitest";
import { MonidAdapter, type MonidEndpoint, monidEndpointToTool, parseMonidName } from "../../src/adapters/monid.js";
import { decide } from "../../src/core/policy.js";
import { clearRegisteredSecrets } from "../../src/core/redact.js";
import type { ProviderConfig } from "../../src/core/types.js";
import { fakeFetch } from "../helpers/fake-fetch.js";

// Shapes copied from real public responses (GET /public/v1/endpoints, 2026-12-09) and the OpenAPI file.
const FREE: MonidEndpoint = {
  provider: "sft",
  providerDisplayName: "Simple Free Tools",
  endpoint: "/free/reddit/search",
  displayName: "Reddit Search",
  displayDescription: "Search Reddit posts for free.",
  price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } },
  tags: ["free"],
  categories: ["reddit", "sft"],
  offer: { label: "Free tier", limits: "50/hour, 200/day" },
};
const PER_RESULT: MonidEndpoint = {
  provider: "apify",
  endpoint: "/apify/instagram-scraper",
  displayName: "Instagram Scraper",
  price: { type: "PER_RESULT", amount: { value: 0.0023, currency: "USD" }, flatFee: { value: 0.001, currency: "USD" }, unit: "result" },
};
const PER_CALL: MonidEndpoint = { provider: "exa", endpoint: "/search", displayName: "Exa search", price: { type: "PER_CALL", amount: { value: 0.007, currency: "USD" } } };
const INSPECTED: MonidEndpoint = {
  ...FREE,
  input: {
    queryParams: { type: "object", properties: { limit: { type: "integer" } } },
    body: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
};
const KEY = "monid_test_key_abcdef123";

const cfg = (over: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id: "monid",
  name: "Monid",
  kind: "monid",
  enabled: true,
  authorization: { allowPaid: false },
  createdAt: "",
  ...over,
});

describe("monid adapter (mocked HTTP)", () => {
  afterEach(() => clearRegisteredSecrets());

  it("maps catalog prices truthfully", () => {
    const f = monidEndpointToTool(FREE);
    expect(f.name).toBe("sft/free/reddit/search");
    expect(f.billing).toMatchObject({ value: "free", source: "official-live" });
    expect(f.price.value).toMatchObject({ usd: 0 });
    expect(f.description).toContain("200/day");

    const r = monidEndpointToTool(PER_RESULT);
    expect(r.billing.value).toBe("paid");
    expect(r.price.value?.usd).toBeCloseTo(0.0033);
    expect(r.price.value?.varies).toBe(true);

    const c = monidEndpointToTool(PER_CALL);
    expect(c.price).toMatchObject({ value: { usd: 0.007, varies: false }, source: "official-live" });

    const u = monidEndpointToTool({ provider: "x", endpoint: "/y", price: null });
    expect(u.billing.value).toBe("unknown");
    expect(u.price).toMatchObject({ value: null, source: "unknown" });
  });

  it("parses names back to provider + endpoint", () => {
    expect(parseMonidName("sft/free/reddit/search")).toEqual({ provider: "sft", endpoint: "/free/reddit/search" });
    expect(() => parseMonidName("nope")).toThrow();
  });

  it("policy: free runs without authorization, paid needs a cap", () => {
    expect(decide(cfg(), monidEndpointToTool(FREE)).allowed).toBe(true);
    expect(decide(cfg(), monidEndpointToTool(PER_CALL)).allowed).toBe(false);
    expect(decide(cfg({ authorization: { allowPaid: true, maxCostPerCallUsd: 0.01 } }), monidEndpointToTool(PER_CALL)).allowed).toBe(true);
  });

  it("searches the public catalog without a key", async () => {
    const { fn, calls } = fakeFetch(() => ({ body: { items: [FREE, PER_CALL], cursor: null, total: 2 } }));
    const a = new MonidAdapter({ id: "monid", fetch: fn });
    const tools = await a.searchTools("reddit search", 5);
    expect(tools.map((t) => t.name)).toEqual(["sft/free/reddit/search", "exa/search"]);
    expect(calls[0].url).toBe("https://api.monid.ai/public/v1/endpoints?q=reddit+search&limit=5");
    expect(calls[0].headers.authorization).toBeUndefined();
  });

  it("describes via public detail without a key, inspect with a key", async () => {
    const pub = fakeFetch((url) => (url.endsWith("/public/v1/providers/sft/endpoints/%2Ffree%2Freddit%2Fsearch") ? { body: FREE } : { status: 404, body: { error: "NOT_FOUND" } }));
    const a = new MonidAdapter({ id: "monid", fetch: pub.fn });
    expect((await a.describeTool("sft/free/reddit/search"))?.inputSchema).toEqual({ type: "object" });
    expect(pub.calls[0].url).toBe("https://api.monid.ai/public/v1/providers/sft/endpoints/%2Ffree%2Freddit%2Fsearch");
    expect(await a.describeTool("sft/missing")).toBeNull();

    const insp = fakeFetch(() => ({ body: INSPECTED }));
    const b = new MonidAdapter({ id: "monid", apiKey: KEY, fetch: insp.fn });
    const t = await b.describeTool("sft/free/reddit/search");
    expect(insp.calls[0]).toMatchObject({ url: "https://api.monid.ai/v1/inspect", method: "POST", body: { provider: "sft", endpoint: "/free/reddit/search" } });
    expect(insp.calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
    expect(t?.inputSchema).toEqual({ type: "object", properties: { limit: { type: "integer" }, query: { type: "string" } }, required: ["query"] });
  });

  it("calls /v1/run with buckets and maxCost, polls 202 runs, reports cost", async () => {
    const { fn, calls } = fakeFetch((url) => {
      if (url.endsWith("/v1/inspect")) return { body: INSPECTED };
      if (url.endsWith("/v1/run")) return { status: 202, body: { runId: "run_1", status: "RUNNING" } };
      if (url.endsWith("/v1/runs/run_1"))
        return { body: { runId: "run_1", status: "COMPLETED", output: { posts: [1] }, billing: { reportedCost: { value: 2300, unit: "MICRO_DOLLAR", currency: "USD" } } } };
      return { status: 500, body: "?" };
    });
    const a = new MonidAdapter({ id: "monid", apiKey: KEY, fetch: fn, pollMs: 1 });
    const r = await a.callTool("sft/free/reddit/search", { query: "mcp", limit: 3 }, { maxCostUsd: 0.05 });
    expect(r.ok).toBe(true);
    expect(r.providerCallId).toBe("run_1");
    expect(r.costUsd).toMatchObject({ value: 0.0023, source: "official-live" });
    const run = calls.find((c) => c.url.endsWith("/v1/run"))!;
    expect(run.body).toEqual({ provider: "sft", endpoint: "/free/reddit/search", input: { pathParams: {}, queryParams: { limit: 3 }, body: { query: "mcp" } }, maxCost: 0.05 });
  });

  it("sends maxCost 0 without paid authorization and surfaces MAX_COST_EXCEEDED", async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.endsWith("/v1/inspect") ? { body: { ...PER_CALL } } : { status: 400, body: { errorCode: "MAX_COST_EXCEEDED", message: "estimate 0.007 > maxCost 0" } },
    );
    const a = new MonidAdapter({ id: "monid", apiKey: KEY, fetch: fn });
    const r = await a.callTool("exa/search", { body: { query: "x" } }, {});
    expect(r.ok).toBe(false);
    expect(r.error).toContain("MAX_COST_EXCEEDED");
    expect(calls[1].body).toMatchObject({ maxCost: 0, input: { body: { query: "x" } } });
  });

  it("forwards the idempotency key header and classifies run state", async () => {
    const { fn, calls } = fakeFetch((url) => (url.endsWith("/v1/inspect") ? { body: FREE } : { body: { runId: "r3", status: "FAILED" } }));
    const a = new MonidAdapter({ id: "monid", apiKey: KEY, fetch: fn });
    const r = await a.callTool("sft/free/reddit/search", { query: "x" }, { idempotencyKey: "as-req-3" });
    expect(calls.find((c) => c.url.endsWith("/v1/run"))!.headers["idempotency-key"]).toBe("as-req-3");
    expect(r).toMatchObject({ ok: false, state: "failed" });
    const blocked = fakeFetch((url) => (url.endsWith("/v1/inspect") ? { body: FREE } : { body: { runId: "r4", status: "BLOCKED" } }));
    expect((await new MonidAdapter({ id: "monid", apiKey: KEY, fetch: blocked.fn }).callTool("sft/free/reddit/search", {}, {})).state).toBe("not_sent");
    expect(a.hasCredentials()).toBe(true);
  });

  it("reports BLOCKED runs and refuses calls without a key", async () => {
    const { fn } = fakeFetch((url) => (url.endsWith("/v1/inspect") ? { body: FREE } : { body: { runId: "r2", status: "BLOCKED", reason: "budget" } }));
    const r = await new MonidAdapter({ id: "monid", apiKey: KEY, fetch: fn }).callTool("sft/free/reddit/search", { q: 1 }, {});
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.content)).toContain("blocked by workspace control");

    const noKey = await new MonidAdapter({ id: "monid", fetch: fn }).callTool("sft/free/reddit/search", {}, {});
    expect(noKey.ok).toBe(false);
    expect(noKey.error).toContain("provider set monid --key-stdin");
  });

  it("reads the wallet balance and redacts the key in errors", async () => {
    const { fn } = fakeFetch((url) => (url.endsWith("/v1/wallet/balance") ? { body: { balance: { value: 4.5, currency: "USD" }, held: { value: 0.2 } } } : { body: { items: [FREE] } }));
    const a = new MonidAdapter({ id: "monid", apiKey: KEY, fetch: fn });
    expect(await a.getBalance()).toMatchObject({ value: 4.5, source: "official-live" });
    expect(await a.testConnection()).toMatchObject({ ok: true, status: "ok", keyChecked: true, balanceUsd: 4.5 });

    const bad = fakeFetch((url) => (url.includes("/public/") ? { body: { items: [FREE] } } : { status: 401, body: `bad key ${KEY}` }));
    const t = await new MonidAdapter({ id: "monid", apiKey: KEY, fetch: bad.fn }).testConnection();
    expect(t).toMatchObject({ ok: false, status: "auth_failed", keyChecked: true, message: "API key rejected (HTTP 401)" });
    await expect(new MonidAdapter({ id: "monid", apiKey: KEY, fetch: bad.fn }).getBalance()).rejects.not.toThrow(KEY);
  });
});
