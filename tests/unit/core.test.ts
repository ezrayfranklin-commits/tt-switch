import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockAdapter, MOCK_TOOLS } from "../../src/adapters/mock.js";
import { decide, toolEnabled } from "../../src/core/policy.js";
import { clearRegisteredSecrets, redact, redactString, registerSecret } from "../../src/core/redact.js";
import { parseToolId, Router } from "../../src/core/router.js";
import { Storage } from "../../src/core/storage.js";
import type { ProviderConfig, ToolInfo } from "../../src/core/types.js";

function cfg(over: Partial<ProviderConfig> = {}): ProviderConfig {
  return { id: "mock", name: "Mock", kind: "mock", enabled: true, authorization: { allowPaid: false }, createdAt: "", ...over };
}
const tool = (name: string) => MOCK_TOOLS.find((t) => t.name === name)! as ToolInfo;

describe("redaction", () => {
  afterEach(() => clearRegisteredSecrets());
  it("masks registered secrets and common key shapes", () => {
    registerSecret("tok_live_ABCDEFG123");
    const s = redactString("token tok_live_ABCDEFG123 and sk-abcdefghijklmnop1234 and Bearer abc.def.ghijkl");
    expect(s).not.toContain("tok_live_ABCDEFG123");
    expect(s).not.toContain("sk-abcdefghijklmnop1234");
    expect(s).not.toContain("abc.def.ghijkl");
  });
  it("masks values under secret-looking keys, keeps others", () => {
    const r = redact({ apiKey: "x1", headers: { Authorization: "Bearer zzz" }, city: "Paris", author: "Ann" }) as Record<string, any>;
    expect(r.apiKey).toBe("***");
    expect(r.headers.Authorization).toBe("***");
    expect(r.city).toBe("Paris");
    expect(r.author).toBe("Ann");
    expect(redact({ tokenConfigured: true, token: { nested: "x" } })).toEqual({ tokenConfigured: true, token: "***" });
  });
});

describe("policy (default deny)", () => {
  it("allows free tools", () => {
    expect(decide(cfg(), tool("echo")).allowed).toBe(true);
  });
  it("blocks unknown billing unless the user marks the provider free", () => {
    expect(decide(cfg(), tool("maybe.paid")).allowed).toBe(false);
    expect(decide(cfg({ billing: "free" }), tool("maybe.paid")).allowed).toBe(true);
  });
  it("blocks paid tools without authorization", () => {
    const d = decide(cfg(), tool("image.generate"));
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/--allow-paid/);
  });
  it("blocks paid tools with unknown price even when authorized", () => {
    expect(decide(cfg({ authorization: { allowPaid: true, maxCostPerCallUsd: 100 } }), tool("mystery.paid")).allowed).toBe(false);
  });
  it("blocks paid tools above the per-call limit, allows within it and forwards the ceiling", () => {
    expect(decide(cfg({ authorization: { allowPaid: true, maxCostPerCallUsd: 0.01 } }), tool("image.generate")).allowed).toBe(false);
    const ok = decide(cfg({ authorization: { allowPaid: true, maxCostPerCallUsd: 0.05 } }), tool("image.generate"));
    expect(ok.allowed).toBe(true);
    expect(ok.maxCostUsd).toBe(0.05);
  });
  it("allowPaid without a ceiling is still blocked", () => {
    expect(decide(cfg({ authorization: { allowPaid: true } }), tool("image.generate")).allowed).toBe(false);
  });
  it("a user billing override of 'paid' on an unknown tool still needs a known price", () => {
    expect(decide(cfg({ billing: "paid", authorization: { allowPaid: true, maxCostPerCallUsd: 1 } }), tool("maybe.paid")).allowed).toBe(false);
  });
});

describe("storage search (SQLite FTS5)", () => {
  let s: Storage;
  beforeEach(() => {
    s = new Storage(":memory:");
    s.replaceProviderTools("mock", MOCK_TOOLS);
  });
  afterEach(() => s.close());
  it("finds tools by keyword with prefix matching", () => {
    expect(s.search("weath", { limit: 5 })[0].tool.name).toBe("weather.lookup");
    expect(s.search("generate picture", { limit: 5 })[0].tool.name).toBe("image.generate");
  });
  it("ranks name matches above description matches", () => {
    const names = s.search("echo text", { limit: 5 }).map((r) => r.tool.name);
    expect(names[0]).toBe("echo");
  });
  it("replaces a provider's tools and filters by provider", () => {
    s.replaceProviderTools("mock", MOCK_TOOLS.slice(0, 1));
    expect(s.countTools("mock")).toBe(1);
    expect(s.search("weather", { limit: 5 })).toHaveLength(0);
    s.upsertTools("other", [MOCK_TOOLS[1]]);
    expect(s.search("weather", { limit: 5, providers: ["mock"] })).toHaveLength(0);
    expect(s.search("weather", { limit: 5, providers: ["other"] })).toHaveLength(1);
  });
  it("falls back to LIKE for text FTS can't split (CJK)", () => {
    s.upsertTools("cn", [{ ...MOCK_TOOLS[0], name: "xhs.search", description: "搜索小红书笔记" }]);
    expect(s.search("小红书", { limit: 5 }).map((r) => r.tool.name)).toContain("xhs.search");
  });
  it("handles quotes and FTS syntax in queries safely", () => {
    expect(() => s.search('"); DROP TABLE tools; -- NEAR AND OR *', { limit: 5 })).not.toThrow();
  });
  it("stores redacted call logs", () => {
    s.logCall({ provider: "p", tool: "t", status: "ok", args: { token: "supersecret", q: "x" } });
    const row = s.recentCalls(1)[0];
    expect(String(row.args)).not.toContain("supersecret");
    expect(String(row.args)).toContain('"q":"x"');
  });
});

describe("router", () => {
  let dir: string;
  let storage: Storage;
  let adapter: MockAdapter;
  let router: Router;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "as-router-"));
    storage = new Storage(path.join(dir, "db.sqlite"));
    adapter = new MockAdapter("mock");
  });
  afterEach(() => {
    storage.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("parses tool ids", () => {
    expect(parseToolId("treg/a.b.c")).toEqual({ provider: "treg", name: "a.b.c" });
    expect(parseToolId("mcp/x/y")).toEqual({ provider: "mcp", name: "x/y" });
    expect(() => parseToolId("nope")).toThrow();
  });

  it("indexes lazily, searches, describes and calls", async () => {
    router = new Router(storage, [{ config: cfg(), adapter }]);
    const { hits } = await router.search("weather");
    expect(hits[0].id).toBe("mock/weather.lookup");
    expect(hits[0].billing).toBe("free");
    const d = await router.describe("mock/echo");
    expect(d.tool.inputSchema).toMatchObject({ required: ["text"] });
    const r = await router.call("mock/echo", { text: "hello" });
    expect(r.ok).toBe(true);
    expect(r.content[0]).toEqual({ type: "text", text: "hello" });
  });

  it("validates arguments before calling the provider", async () => {
    router = new Router(storage, [{ config: cfg(), adapter }]);
    const r = await router.call("mock/echo", {});
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/required/);
    expect(adapter.calls).toHaveLength(0);
  });

  it("never reaches the adapter for blocked calls, and logs them", async () => {
    router = new Router(storage, [{ config: cfg(), adapter }]);
    for (const t of ["image.generate", "mystery.paid", "maybe.paid"]) {
      const r = await router.call(`mock/${t}`, { prompt: "x" });
      expect(r.blocked).toBe(true);
    }
    expect(adapter.calls).toHaveLength(0);
    expect(storage.recentCalls(10).filter((c) => c.status === "blocked")).toHaveLength(3);
  });

  it("forwards the per-call ceiling on authorized paid calls", async () => {
    router = new Router(storage, [{ config: cfg({ authorization: { allowPaid: true, maxCostPerCallUsd: 0.05 } }), adapter }]);
    const r = await router.call("mock/image.generate", { prompt: "cat" });
    expect(r.ok).toBe(true);
    expect(adapter.calls[0].opts.maxCostUsd).toBe(0.05);
    expect(storage.recentCalls(1)[0].cost_usd).toBe(0.04);
  });

  it("hides tools the user switched off from search and refuses their calls (disabled_by_user)", async () => {
    router = new Router(storage, [{ config: cfg({ toolPolicy: { mode: "denylist", tools: ["weather.lookup"] } }), adapter }]);
    const { hits } = await router.search("weather");
    expect(hits.map((h) => h.id)).not.toContain("mock/weather.lookup");
    const all = await router.search("weather", { includeDisabled: true });
    expect(all.hits.find((h) => h.id === "mock/weather.lookup")).toMatchObject({ enabled: false });
    const r = await router.call("mock/weather.lookup", { city: "Paris" });
    expect(r).toMatchObject({ ok: false, blocked: true });
    expect(r.error).toContain("turned off by the user");
    expect(r.error).toContain("provider set mock --enable-tool weather.lookup");
    expect(adapter.calls).toHaveLength(0);
    expect(storage.recentCalls(1)[0]).toMatchObject({ status: "blocked", tool: "weather.lookup" });
    expect((await router.call("mock/echo", { text: "hi" })).ok).toBe(true);
  });

  it("allowlist keeps only the listed tools", async () => {
    router = new Router(storage, [{ config: cfg({ toolPolicy: { mode: "allowlist", tools: ["echo"] } }), adapter }]);
    expect((await router.call("mock/echo", { text: "hi" })).ok).toBe(true);
    expect((await router.call("mock/weather.lookup", { city: "x" })).blocked).toBe(true);
    expect(toolEnabled(undefined, "x")).toBe(true);
    expect(toolEnabled({ mode: "all", tools: ["x"] }, "x")).toBe(true);
    expect(decide(cfg({ toolPolicy: { mode: "denylist", tools: ["echo"] } }), tool("echo"))).toMatchObject({ allowed: false, code: "disabled_by_user" });
  });

  it("summarises the call log for logs summary", async () => {
    router = new Router(storage, [{ config: cfg({ authorization: { allowPaid: true, maxCostPerCallUsd: 0.05 } }), adapter }]);
    await router.call("mock/echo", { text: "a" });
    await router.call("mock/image.generate", { prompt: "cat" });
    await router.call("mock/mystery.paid", {});
    const s = storage.callSummary();
    expect(s).toMatchObject({ totalCalls: 3, okCalls: 2, blockedCalls: 1, paidCalls: 1, freeCalls: 2, totalCostUsd: 0.04 });
    expect(s.byProvider).toEqual([{ provider: "mock", calls: 3, costUsd: 0.04 }]);
    expect(s.byDay).toHaveLength(1);
    expect(storage.callSummary("2999-01-01").totalCalls).toBe(0);
    await router.refreshIndex();
    expect(storage.listProviderTools("mock").length).toBe(MOCK_TOOLS.length);
  });

  it("ignores disabled providers and reports unknown ones", async () => {
    router = new Router(storage, [{ config: cfg({ enabled: false }), adapter }]);
    expect(router.providerIds).toEqual([]);
    await expect(router.describe("mock/echo")).rejects.toThrow(/Unknown or disabled/);
  });

  it("a failing provider does not break search or calls to other providers", async () => {
    let listCalls = 0;
    const broken = {
      kind: "mock",
      id: "broken",
      capabilities: () => ({ methods: ["listTools", "searchTools", "callTool"] as const, defaultBilling: { value: "free" as const, source: "manual" as const } }),
      listTools: async () => {
        listCalls++;
        throw new Error("upstream crashed");
      },
      searchTools: async () => {
        throw new Error("search down");
      },
      callTool: async () => {
        throw new Error("call exploded");
      },
    };
    router = new Router(storage, [
      { config: cfg({ id: "broken", billing: "free" }), adapter: broken as never },
      { config: cfg(), adapter },
    ]);
    const r1 = await router.search("weather");
    expect(r1.hits[0].id).toBe("mock/weather.lookup");
    expect(r1.errors.broken).toMatch(/search down/);
    await router.search("echo");
    expect(listCalls).toBe(1); // failed index is not retried on every search
    storage.upsertTools("broken", [MOCK_TOOLS[0]]);
    const c = await router.call("broken/echo", { text: "x" });
    expect(c).toMatchObject({ ok: false, error: "call exploded" });
    expect((await router.call("mock/echo", { text: "still works" })).ok).toBe(true);
  });

  it("lists providers with methods and authorization", () => {
    router = new Router(storage, [{ config: cfg(), adapter }]);
    const [p] = router.listProviders();
    expect(p).toMatchObject({ id: "mock", paidCallsAllowed: false, methods: expect.arrayContaining(["callTool"]) });
  });
});
