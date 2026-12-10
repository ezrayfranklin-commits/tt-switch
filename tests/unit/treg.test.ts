import { afterEach, describe, expect, it } from "vitest";
import { endpointToTool, type TregEndpoint, TregAdapter } from "../../src/adapters/treg.js";
import { clearRegisteredSecrets, redactString } from "../../src/core/redact.js";

// Shapes copied from real public catalog responses (GET /catalog/search, /catalog/endpoints/<id>, 2026-12-09).
const GET_ENDPOINT: TregEndpoint = {
  id: "scrapecreators.reddit.search.posts",
  provider: "scrapecreators",
  provider_display: "ScrapeCreators",
  name: "Search Reddit posts by keyword",
  summary: "Searches across all of Reddit for posts matching a query.",
  method: "GET",
  kind: "data",
  platform: "reddit",
  capability: "reddit.search.posts",
  cost: { type: "per_call", value: 1, currency: "credit", unit: "call", source: "rate_card_api", checked: "2026-07-28", confidence: "verified", usd: 0.00188 },
  input: {
    queryParams: {
      query: { type: "string", required: true, note: "Search query", example: "ai" },
      sort: { type: "string", required: false, enum: ["relevance", "new"] },
    },
  },
};
const POST_ENDPOINT: TregEndpoint = {
  id: "treg.people.email.find",
  name: "people.email.find — routed",
  method: "POST",
  kind: "routed",
  cost: { type: "per_success", value: 0.00095, currency: "USD", unit: "call", source: "inferred", confidence: "documented", usd: 0.00095 },
  input: { bodyType: "json", body: { domain: { type: "string" }, full_name: { type: "string" } } },
};
const NO_PRICE: TregEndpoint = { id: "x.unpriced", method: "GET", cost: null, input: {} };

const TOKEN = "treg_test_token_123456";

function fakeFetch(handler: (url: string, init: RequestInit) => { status?: number; body: unknown; headers?: Record<string, string> }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const r = handler(String(url), init);
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { fn, calls };
}

function router(url: string) {
  if (url.includes("/catalog/search")) return { body: { results: [GET_ENDPOINT, POST_ENDPOINT, NO_PRICE] } };
  if (url.includes("/catalog/endpoints/scrapecreators.reddit.search.posts")) return { body: { endpoint: GET_ENDPOINT } };
  if (url.includes("/catalog/endpoints/treg.people.email.find")) return { body: { endpoint: POST_ENDPOINT } };
  if (url.includes("/catalog/endpoints/")) return { status: 404, body: { error: "not_found" } };
  if (url.includes("/call/")) return { body: { ok: true, echo: url }, headers: { "x-treg-cost-micro": "1880", "x-treg-call-id": "call_1" } };
  return { status: 500, body: "?" };
}

describe("treg adapter (mocked HTTP)", () => {
  afterEach(() => clearRegisteredSecrets());

  it("maps catalog endpoints to tools with price source official-live", () => {
    const t = endpointToTool(GET_ENDPOINT);
    expect(t.name).toBe("scrapecreators.reddit.search.posts");
    expect(t.inputSchema).toMatchObject({ properties: { query: { type: "string" } }, required: ["query"] });
    expect(t.billing.value).toBe("paid");
    expect(t.price).toMatchObject({ value: { usd: 0.00188, model: "per_call" }, source: "official-live" });
    expect(t.tags).toContain("reddit");
  });

  it("marks missing prices unknown", () => {
    expect(endpointToTool(NO_PRICE).price).toMatchObject({ value: null, source: "unknown" });
  });

  it("searches the public catalog without sending a token", async () => {
    const f = fakeFetch(router);
    const a = new TregAdapter({ id: "treg", token: TOKEN, fetch: f.fn });
    const tools = await a.searchTools("reddit", 2);
    expect(tools).toHaveLength(2);
    expect(f.calls[0].url).toBe("https://treg.to/catalog/search?q=reddit&limit=2");
    expect(JSON.stringify(f.calls[0].init.headers)).not.toContain(TOKEN);
  });

  it("describe returns null on 404", async () => {
    const a = new TregAdapter({ id: "treg", fetch: fakeFetch(router).fn });
    expect(await a.describeTool("nope.nope")).toBeNull();
  });

  it("GET call: query params, token header, cost ceiling, cost from X-Treg-Cost-Micro", async () => {
    const f = fakeFetch(router);
    const a = new TregAdapter({ id: "treg", token: TOKEN, fetch: f.fn });
    const r = await a.callTool("scrapecreators.reddit.search.posts", { query: "ai agents", sort: "new" }, { maxCostUsd: 0.01 });
    const call = f.calls.find((c) => c.url.includes("/call/"))!;
    expect(call.url).toBe("https://treg.to/call/scrapecreators.reddit.search.posts?query=ai+agents&sort=new");
    expect(call.init.method).toBe("GET");
    const h = call.init.headers as Record<string, string>;
    expect(h["X-Treg-Token"]).toBe(TOKEN);
    expect(h["X-Treg-Route-Max-Cost"]).toBe("0.01");
    expect(r.ok).toBe(true);
    expect(r.costUsd).toMatchObject({ value: 0.00188, source: "official-live" });
    expect(r.providerCallId).toBe("call_1");
  });

  it("POST call sends a JSON body", async () => {
    const f = fakeFetch(router);
    const a = new TregAdapter({ id: "treg", token: TOKEN, fetch: f.fn });
    await a.callTool("treg.people.email.find", { domain: "example.com", full_name: "Ann Lee" }, { maxCostUsd: 0.5 });
    const call = f.calls.find((c) => c.url.includes("/call/"))!;
    expect(call.init.method).toBe("POST");
    expect(JSON.parse(String(call.init.body))).toEqual({ domain: "example.com", full_name: "Ann Lee" });
  });

  it("forwards the idempotency key and classifies failures for routing", async () => {
    const f = fakeFetch((url) =>
      url.includes("/call/")
        ? url.includes("blocked")
          ? { status: 451, body: { error: "blocked" } }
          : { status: 402, body: { error: "balance" }, headers: { "X-Treg-Error": "1", "X-Treg-Error-Code": "insufficient_balance" } }
        : router(url),
    );
    const a = new TregAdapter({ id: "treg", token: TOKEN, fetch: f.fn });
    const r = await a.callTool("scrapecreators.reddit.search.posts", { query: "x" }, { idempotencyKey: "as-req-1" });
    expect((f.calls.find((c) => c.url.includes("/call/"))!.init.headers as Record<string, string>)["Idempotency-Key"]).toBe("as-req-1");
    expect(r).toMatchObject({ ok: false, state: "not_sent", error: "treg HTTP 402 insufficient_balance" });
    expect(a.hasCredentials()).toBe(true);
    expect(new TregAdapter({ id: "treg" }).hasCredentials()).toBe(false);
  });

  it("refuses to call without a token and makes no request", async () => {
    const f = fakeFetch(router);
    const a = new TregAdapter({ id: "treg", fetch: f.fn });
    const r = await a.callTool("scrapecreators.reddit.search.posts", { query: "x" }, {});
    expect(r.ok).toBe(false);
    expect(f.calls.some((c) => c.url.includes("/call/"))).toBe(false);
  });

  it("keeps the token out of error output", async () => {
    const f = fakeFetch((url) => (url.includes("/call/") ? { status: 401, body: `bad token ${TOKEN}` } : router(url)));
    const a = new TregAdapter({ id: "treg", token: TOKEN, fetch: f.fn });
    const r = await a.callTool("scrapecreators.reddit.search.posts", { query: "x" }, {});
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(redactString(`x ${TOKEN}`)).toBe("x ***");
  });

  it("connection test without a token uses the free catalog only", async () => {
    const f = fakeFetch(router);
    const r = await new TregAdapter({ id: "treg", fetch: f.fn }).testConnection();
    expect(r).toMatchObject({ ok: true, status: "warning_no_key", keyChecked: false, details: { keyConfigured: false } });
    expect(f.calls.every((c) => c.url.includes("/catalog/"))).toBe(true);
  });

  it("no-token call hint points at provider set", async () => {
    const r = await new TregAdapter({ id: "treg-work", fetch: fakeFetch(router).fn }).callTool("scrapecreators.reddit.search.posts", { query: "x" }, {});
    expect(r.error).toContain("every-free-api provider set treg-work --key-stdin");
  });
});

// GET /orgs and GET /orgs/{id}/balance shapes are not public; these follow the OpenAPI notes
// (integer org id, integer micro-USD `*_micro` amounts with a USD display twin). Real calls are blocked
// until a Treg key is authorized for testing.
function orgRouter(balance: unknown, orgs: unknown = [{ id: 42, name: "ezra" }]) {
  return (url: string, init: RequestInit) => {
    const token = (init.headers as Record<string, string> | undefined)?.["X-Treg-Token"];
    if (url.endsWith("/orgs")) return token === TOKEN ? { body: orgs } : { status: 401, body: { detail: "not authenticated" } };
    if (url.includes("/orgs/42/balance")) return token === TOKEN ? { body: balance } : { status: 401, body: { detail: "not authenticated" } };
    return router(url);
  };
}

describe("treg balance and key check (mocked HTTP)", () => {
  afterEach(() => clearRegisteredSecrets());

  it("reads the team balance from the integer micro-USD field, never the USD twin", async () => {
    const f = fakeFetch(orgRouter({ balance_micro: 12_345_678, balance_usd: "99.99", held_micro: 500_000 }));
    const a = new TregAdapter({ id: "treg", token: TOKEN, fetch: f.fn });
    expect(a.capabilities().methods).toContain("getBalance");
    const b = await a.getBalance();
    expect(b).toMatchObject({ value: 12.345678, source: "official-live" });
    expect(b.note).toContain("ezra");
    expect(b.note).toContain("held $0.5");
    expect(f.calls.map((c) => c.url)).toEqual(["https://treg.to/orgs", "https://treg.to/orgs/42/balance?limit=1"]);
    expect(f.calls.every((c) => !c.url.includes("/call/") && (c.init.method ?? "GET") === "GET")).toBe(true);
  });

  it("accepts a nested or string micro field and refuses to guess when none is present", async () => {
    expect((await new TregAdapter({ id: "treg", token: TOKEN, fetch: fakeFetch(orgRouter({ balance: { available_micro: "2000000" } })).fn }).getBalance()).value).toBe(2);
    await expect(new TregAdapter({ id: "treg", token: TOKEN, fetch: fakeFetch(orgRouter({ balance_usd: 5 })).fn }).getBalance()).rejects.toThrow(/micro-USD/);
    await expect(new TregAdapter({ id: "treg", token: TOKEN, fetch: fakeFetch(orgRouter({}, [])).fn }).getBalance()).rejects.toThrow(/no team/);
  });

  it("getBalance without a token sends nothing", async () => {
    const f = fakeFetch(orgRouter({ balance_micro: 1 }));
    await expect(new TregAdapter({ id: "treg", fetch: f.fn }).getBalance()).rejects.toThrow(/provider set treg --key-stdin/);
    expect(f.calls).toHaveLength(0);
  });

  it("connection test verifies the key with GET /orgs and reports the balance", async () => {
    const f = fakeFetch(orgRouter({ balance_micro: 3_000_000 }));
    const r = await new TregAdapter({ id: "treg", token: TOKEN, fetch: f.fn }).testConnection();
    expect(r).toMatchObject({ ok: true, status: "ok", keyChecked: true, balanceUsd: 3, details: { keyConfigured: true, teams: 1 } });
    expect(f.calls.some((c) => c.url.includes("/call/"))).toBe(false);
  });

  it("a rejected key is auth_failed and the token never appears", async () => {
    const bad = "treg_wrong_token_999999";
    const f = fakeFetch((url, init) => (url.endsWith("/orgs") ? { status: 401, body: `bad ${bad}` } : orgRouter({})(url, init)));
    const r = await new TregAdapter({ id: "treg", token: bad, fetch: f.fn }).testConnection();
    expect(r).toMatchObject({ ok: false, status: "auth_failed", keyChecked: true, message: "API key rejected (HTTP 401)" });
    expect(JSON.stringify(r)).not.toContain(bad);
  });

  it("an unreachable catalog is network_error; a balance shape surprise still counts as a valid key", async () => {
    const down = fakeFetch(() => ({ status: 503, body: "down" }));
    expect(await new TregAdapter({ id: "treg", token: TOKEN, fetch: down.fn }).testConnection()).toMatchObject({ ok: false, status: "network_error", keyChecked: false });
    const odd = await new TregAdapter({ id: "treg", token: TOKEN, fetch: fakeFetch(orgRouter({ weird: true })).fn }).testConnection();
    expect(odd).toMatchObject({ ok: true, status: "ok", keyChecked: true, balanceUsd: null });
    expect(odd.message).toContain("balance unavailable");
  });
});
