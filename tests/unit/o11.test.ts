import { afterEach, describe, expect, it } from "vitest";
import { O11Adapter, o11Price, o11RefToTool, type O11ToolRef, rankIds } from "../../src/adapters/o11.js";
import { decide } from "../../src/core/policy.js";
import { clearRegisteredSecrets } from "../../src/core/redact.js";
import type { ProviderConfig } from "../../src/core/types.js";
import { fakeFetch } from "../helpers/fake-fetch.js";

// Shapes copied from GET /v1/tool-reference/index.json and one <sha>.json (2026-12-09), plus the OpenAPI file.
const REF: O11ToolRef = {
  id: "adyntel.meta-ads.library.advertiser",
  provider: "adyntel",
  name: "Find a company's Facebook and Instagram ads",
  description: "Get one page of a company’s Facebook and Instagram ads.",
  request: {
    method: "POST",
    bodyType: "json",
    input: { body: { company_domain: { type: "string", required: true, example: "nike.com" }, country_code: { type: "string", note: "ISO country" } } },
  },
  authentication: { requiresCustomerCredentials: false, credentialProvider: "adyntel" },
  execution: { effect: "read", availability: "configured" },
  capturedPrice: { micros: "12800", basis: "variable", evidence: "One result page at published PAYG $64/5000 credits." },
};
const FREE_REF: O11ToolRef = { id: "o11.free.echo", provider: "o11", name: "Echo", capturedPrice: { micros: "0", basis: "free" } };
const INDEX = {
  schemaVersion: 1,
  toolCount: 3,
  tools: [
    { id: REF.id, file: "aaa.json" },
    { id: FREE_REF.id, file: "bbb.json" },
    { id: "tomba.people.email.find", file: "ccc.json" },
  ],
};
const KEY = "o11_card_key_test_998877";

function catalog(url: string) {
  if (url.endsWith("/v1/tool-reference/index.json")) return { body: INDEX };
  if (url.endsWith("/aaa.json")) return { body: REF };
  if (url.endsWith("/bbb.json")) return { body: FREE_REF };
  return { status: 404, body: { error: "NOT_FOUND" } };
}

const cfg = (over: Partial<ProviderConfig> = {}): ProviderConfig => ({ id: "o11", name: "o11", kind: "o11", enabled: true, authorization: { allowPaid: false }, createdAt: "", ...over });

describe("o11 adapter (mocked HTTP)", () => {
  afterEach(() => clearRegisteredSecrets());

  it("maps prices: captured = local-estimate, find_tools/inspect = official-live", () => {
    const t = o11RefToTool(REF);
    expect(t.billing).toMatchObject({ value: "paid", source: "local-estimate" });
    expect(t.price.value).toMatchObject({ usd: 0.0128, varies: true, model: "variable" });
    expect(t.inputSchema).toEqual({
      type: "object",
      properties: { company_domain: { type: "string", examples: ["nike.com"] }, country_code: { type: "string", description: "ISO country" } },
      required: ["company_domain"],
    });
    expect(o11RefToTool(FREE_REF).billing.value).toBe("free");
    const live = o11Price({ micros: "5000", basis: "call" }, "official-live");
    expect(live.price).toMatchObject({ value: { usd: 0.005, varies: false }, source: "official-live" });
    const range = o11Price({ micros: "1000", basis: "result", priceMaxMicros: "40000" }, "official-live");
    expect(range.price.value?.usd).toBe(0.04);
    expect(o11Price(undefined, "official-live").billing.value).toBe("unknown");
  });

  it("reads JSON-Schema input groups (queryParams/body) and marks requires_adapter tools unavailable", () => {
    // Shape of scrapecreators.reddit.search.posts and crawl4ai.youtube.video.captions in the real tool reference (2026-12).
    const t = o11RefToTool({
      id: "scrapecreators.reddit.search.posts",
      request: {
        method: "GET",
        input: {
          queryParams: {
            type: "object",
            properties: { query: { type: "string", minLength: 1 }, sort: { type: "string", enum: ["relevance", "new"], example: "relevance" } },
            required: ["query"],
            additionalProperties: false,
          },
        },
      },
      execution: { effect: "read", availability: "configured" },
      capturedPrice: { micros: "1880", basis: "variable" },
    });
    expect(t.inputSchema).toEqual({
      type: "object",
      properties: { query: { type: "string", minLength: 1 }, sort: { type: "string", enum: ["relevance", "new"], examples: ["relevance"] } },
      required: ["query"],
    });
    expect(t.unavailable).toBeUndefined();
    const u = o11RefToTool({
      id: "crawl4ai.youtube.video.captions",
      request: { input: { body: { type: "object", properties: { video: { type: "string" } }, required: ["video"] } } },
      execution: { availability: "requires_adapter", unavailableReason: "not released" },
    });
    expect(u.inputSchema).toMatchObject({ required: ["video"] });
    expect(u.unavailable).toBe("o11 availability=requires_adapter: not released");
  });

  it("policy: estimate-priced paid tool still needs authorization and a cap", () => {
    expect(decide(cfg(), o11RefToTool(REF)).allowed).toBe(false);
    expect(decide(cfg({ authorization: { allowPaid: true, maxCostPerCallUsd: 0.05 } }), o11RefToTool(REF)).allowed).toBe(true);
    expect(decide(cfg(), o11RefToTool(FREE_REF)).allowed).toBe(true);
  });

  it("ranks index ids by query tokens", () => {
    const ids = INDEX.tools.map((t) => t.id);
    expect(rankIds(ids, "facebook ads library", 5)[0]).toBe(REF.id);
    expect(rankIds(ids, "find people emails", 5)).toEqual(["tomba.people.email.find"]);
    expect(rankIds(ids, "the of", 5)).toEqual([]);
  });

  it("searches the public tool reference without a key (no auth header)", async () => {
    const { fn, calls } = fakeFetch(catalog);
    const a = new O11Adapter({ id: "o11", fetch: fn });
    const tools = await a.searchTools("meta ads advertiser", 5);
    expect(tools.map((t) => t.name)).toEqual([REF.id]);
    expect(calls.every((c) => c.headers.authorization === undefined)).toBe(true);
    // index is cached
    await a.searchTools("echo", 5);
    expect(calls.filter((c) => c.url.endsWith("index.json"))).toHaveLength(1);
  });

  it("uses find_tools with a key, and inspect for a live price on describe", async () => {
    const { fn, calls } = fakeFetch((url, c) => {
      if (url.endsWith("/v1/find_tools")) return { body: { items: [{ id: REF.id, name: REF.name, provider: "adyntel", price: { micros: "12000", basis: "call" } }] } };
      if (url.endsWith("/v1/inspect")) return { body: { id: c.body.id, price: { micros: "11000", basis: "call" } } };
      return catalog(url);
    });
    const a = new O11Adapter({ id: "o11", apiKey: KEY, fetch: fn });
    const s = await a.searchTools("meta ads", 3);
    expect(s[0].price).toMatchObject({ value: { usd: 0.012 }, source: "official-live" });
    expect(calls[0]).toMatchObject({ method: "POST", body: { query: "meta ads", limit: 3, format: "detailed" } });
    expect(calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
    const d = await a.describeTool(REF.id);
    expect(d?.price).toMatchObject({ value: { usd: 0.011 }, source: "official-live" });
    expect(d?.inputSchema).toMatchObject({ required: ["company_domain"] });
    expect(await new O11Adapter({ id: "o11", fetch: fn }).describeTool("no.such.tool")).toBeNull();
  });

  it("calls with maxCostMicros, waits on pending receipts, reads billedMicros", async () => {
    const { fn, calls } = fakeFetch((url) => {
      if (url.endsWith("/v1/call")) return { body: { id: "inv-1", state: "executing", reservedMicros: "12800", billedMicros: null } };
      if (url.endsWith("/v1/get_invocation")) return { body: { id: "inv-1", state: "succeeded", result: { ads: [] }, billedMicros: "12800" } };
      return { status: 500, body: "?" };
    });
    const a = new O11Adapter({ id: "o11", apiKey: KEY, fetch: fn });
    const r = await a.callTool(REF.id, { company_domain: "nike.com" }, { maxCostUsd: 0.05 });
    expect(r).toMatchObject({ ok: true, providerCallId: "inv-1", costUsd: { value: 0.0128, source: "official-live" } });
    expect(calls[0].body).toEqual({ tool: REF.id, params: { company_domain: "nike.com" }, maxCostMicros: "50000" });
    expect(calls[1].body).toEqual({ id: "inv-1", waitSeconds: 25 });
  });

  it("sends the idempotency key in the body and classifies call state", async () => {
    const { fn, calls } = fakeFetch(() => ({ body: { id: "inv-9", state: "unknown", billedMicros: null } }));
    const a = new O11Adapter({ id: "o11", apiKey: KEY, fetch: fn });
    const r = await a.callTool("x", {}, { idempotencyKey: "as-req-2" });
    expect(calls[0].body.idempotencyKey).toBe("as-req-2");
    expect(r).toMatchObject({ ok: false, state: "unknown", providerCallId: "inv-9" });
    const refused = fakeFetch(() => ({ status: 400, body: { error: "OVER_LIMIT" } }));
    expect((await new O11Adapter({ id: "o11", apiKey: KEY, fetch: refused.fn }).callTool("x", {}, {})).state).toBe("not_sent");
    const down = fakeFetch(() => ({ status: 503, body: "busy" }));
    expect((await new O11Adapter({ id: "o11", apiKey: KEY, fetch: down.fn }).callTool("x", {}, {})).state).toBe("unknown");
    expect((await new O11Adapter({ id: "o11", fetch: fn }).callTool("x", {}, {})).state).toBe("not_sent");
    expect(new O11Adapter({ id: "o11", fetch: fn }).hasCredentials()).toBe(false);
  });

  it("sends maxCostMicros 0 without authorization and reports failures", async () => {
    const { fn, calls } = fakeFetch(() => ({ status: 400, body: { error: "OVER_LIMIT", retryable: false } }));
    const r = await new O11Adapter({ id: "o11", apiKey: KEY, fetch: fn }).callTool("o11.free.echo", {}, {});
    expect(r.ok).toBe(false);
    expect(r.error).toContain("OVER_LIMIT");
    expect(calls[0].body.maxCostMicros).toBe("0");
    const failed = fakeFetch(() => ({ body: { id: "inv-2", state: "failed", billedMicros: "0", error: "RATE_LIMITED" } }));
    const f = await new O11Adapter({ id: "o11", apiKey: KEY, fetch: failed.fn }).callTool("x", {}, {});
    expect(f).toMatchObject({ ok: false, error: "o11 failed", costUsd: { value: 0 } });
    expect((await new O11Adapter({ id: "o11", fetch: fn }).callTool("x", {}, {})).error).toContain("provider set o11 --key-stdin");
  });

  it("reads the card balance; test works with and without a key", async () => {
    const { fn, calls } = fakeFetch((url) => (url.endsWith("/v1/balance") ? { body: { availableMicros: "2500000", reservedMicros: "12800", status: "active" } } : catalog(url)));
    const a = new O11Adapter({ id: "o11", apiKey: KEY, fetch: fn });
    expect(await a.getBalance()).toMatchObject({ value: 2.5, source: "official-live" });
    expect(calls[0]).toMatchObject({ method: "POST", body: {} });
    expect(await a.testConnection()).toMatchObject({ ok: true, status: "ok", keyChecked: true, details: { tools: 3, keyConfigured: true } });
    expect(await new O11Adapter({ id: "o11", fetch: fn }).testConnection()).toMatchObject({ ok: true, status: "warning_no_key", details: { keyConfigured: false } });
  });
});
