import { afterEach, describe, expect, it } from "vitest";
import { parseTRName, ToolRouterAdapter, type TRTool, trSkillToTool } from "../../src/adapters/toolrouter.js";
import { decide } from "../../src/core/policy.js";
import { clearRegisteredSecrets } from "../../src/core/redact.js";
import type { ProviderConfig } from "../../src/core/types.js";
import { fakeFetch } from "../helpers/fake-fetch.js";

// Shapes copied from GET /v1/tools/search?q=screenshot (2026-12-09) and the OpenAPI file.
const TOOL: TRTool = {
  name: "web-screenshot",
  displayName: "Web Screenshot",
  subtitle: "Screenshot any page at any viewport",
  categories: ["web"],
  skills: [
    {
      name: "capture_remote",
      displayName: "Capture Remote Screenshot",
      description: "Capture a public page as a PNG.",
      inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      pricing: "paid",
      annotations: { readOnlyHint: true, execution: { estimatedSeconds: 12, mode: "sync" } },
    },
    { name: "viewports", description: "List viewport presets.", inputSchema: { type: "object", properties: {} }, pricing: "free" },
  ],
  requirements: [{ name: "browserless", displayName: "Browserless" }],
};
const KEY = "tr_live_testkey_0123456789";
const cfg = (over: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id: "toolrouter",
  name: "ToolRouter",
  kind: "toolrouter",
  enabled: true,
  authorization: { allowPaid: false },
  createdAt: "",
  ...over,
});

describe("toolrouter adapter (mocked HTTP)", () => {
  afterEach(() => clearRegisteredSecrets());

  it("expands skills into <tool>/<skill> tools with truthful prices", () => {
    const paid = trSkillToTool(TOOL, TOOL.skills![0]);
    expect(paid.name).toBe("web-screenshot/capture_remote");
    expect(paid.billing).toMatchObject({ value: "paid", source: "official-live" });
    expect(paid.price).toMatchObject({ value: null, source: "unknown" });
    expect(paid.description).toContain("Browserless");
    const free = trSkillToTool(TOOL, TOOL.skills![1]);
    expect(free.billing.value).toBe("free");
    expect(free.price).toMatchObject({ value: { usd: 0 }, source: "official-live" });
    expect(trSkillToTool(TOOL, { name: "x" }).billing.value).toBe("unknown");
    expect(parseTRName("web-screenshot/capture_remote")).toEqual({ tool: "web-screenshot", skill: "capture_remote" });
  });

  it("policy: free skills run, paid skills stay blocked even with paid authorization (no price)", () => {
    expect(decide(cfg(), trSkillToTool(TOOL, TOOL.skills![1])).allowed).toBe(true);
    const paid = trSkillToTool(TOOL, TOOL.skills![0]);
    expect(decide(cfg(), paid).allowed).toBe(false);
    expect(decide(cfg({ authorization: { allowPaid: true, maxCostPerCallUsd: 15 } }), paid).allowed).toBe(false);
  });

  it("searches and describes the public catalog without a key", async () => {
    const { fn, calls } = fakeFetch((url) => {
      if (url.includes("/v1/tools/search")) return { body: { tools: [TOOL] } };
      if (url.endsWith("/v1/tools/web-screenshot")) return { body: TOOL };
      return { status: 404, body: { error: "not_found" } };
    });
    const a = new ToolRouterAdapter({ id: "toolrouter", fetch: fn });
    expect((await a.searchTools("screenshot", 1)).map((t) => t.name)).toEqual(["web-screenshot/capture_remote"]);
    expect(calls[0].url).toBe("https://api.toolrouter.com/v1/tools/search?q=screenshot");
    expect(calls[0].headers.authorization).toBeUndefined();
    expect((await a.describeTool("web-screenshot/viewports"))?.billing.value).toBe("free");
    expect(await a.describeTool("web-screenshot/nope")).toBeNull();
    expect(await a.describeTool("gone/skill")).toBeNull();
  });

  it("calls a skill and reports usage.cost", async () => {
    const { fn, calls } = fakeFetch(() => ({
      body: { id: "call_9", status: "success", output: { presets: ["desktop"] }, usage: { cost: 0, currency: "USD", credits_remaining: 4.2 } },
    }));
    const r = await new ToolRouterAdapter({ id: "toolrouter", apiKey: KEY, fetch: fn }).callTool("web-screenshot/viewports", { a: 1 }, {});
    expect(r).toMatchObject({ ok: true, providerCallId: "call_9", costUsd: { value: 0, source: "official-live" } });
    expect(calls[0]).toMatchObject({ url: "https://api.toolrouter.com/v1/tools/call", method: "POST", body: { tool: "web-screenshot", skill: "viewports", input: { a: 1 } } });
    expect(calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it("polls async jobs", async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.endsWith("/v1/tools/call")
        ? { status: 202, body: { id: null, status: "pending", job_id: "job_1", poll_url: "/v1/jobs/job_1", usage: { cost: 0.02 } } }
        : { body: { status: "completed", result: { png: "url" } } },
    );
    const r = await new ToolRouterAdapter({ id: "toolrouter", apiKey: KEY, fetch: fn, pollMs: 1 }).callTool("web-screenshot/capture_remote", { url: "https://x" }, {});
    expect(r).toMatchObject({ ok: true, providerCallId: "job_1", costUsd: { value: 0.02 } });
    expect(calls[1].url).toBe("https://api.toolrouter.com/v1/jobs/job_1");
  });

  it("surfaces 402/429 and missing-key errors", async () => {
    const { fn } = fakeFetch(() => ({ status: 402, body: { error: "insufficient_credits" } }));
    const r = await new ToolRouterAdapter({ id: "toolrouter", apiKey: KEY, fetch: fn }).callTool("a/b", {}, {});
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toContain("HTTP 402");
    expect((await new ToolRouterAdapter({ id: "toolrouter", fetch: fn }).callTool("a/b", {}, {})).error).toContain("provider set toolrouter --key-stdin");
    const err = fakeFetch(() => ({ body: { id: "c", status: "error", error: { message: "bad input" } } }));
    expect((await new ToolRouterAdapter({ id: "toolrouter", apiKey: KEY, fetch: err.fn }).callTool("a/b", {}, {})).ok).toBe(false);
  });

  it("reads the balance and tests the connection", async () => {
    const { fn } = fakeFetch((url) => (url.endsWith("/v1/billing/balance") ? { body: { available_usd: 3.75, plan: "payg", accounts: [] } } : { body: { tools: [TOOL] } }));
    const a = new ToolRouterAdapter({ id: "toolrouter", apiKey: KEY, fetch: fn });
    expect(await a.getBalance()).toMatchObject({ value: 3.75, source: "official-live" });
    expect(await a.testConnection()).toMatchObject({ ok: true, status: "ok", keyChecked: true, details: { keyConfigured: true } });
    expect(await new ToolRouterAdapter({ id: "toolrouter", fetch: fn }).testConnection()).toMatchObject({ ok: true, status: "warning_no_key", details: { keyConfigured: false } });
  });
});
