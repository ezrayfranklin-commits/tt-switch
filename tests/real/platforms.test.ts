/**
 * Real tests for Monid, o11 and ToolRouter. Off by default (npm run test:real).
 * Only public, no-account, zero-cost endpoints: catalog search/detail, the o11 tool reference and
 * ToolRouter's unauthenticated MCP tools/list. No key, no account, no tool call.
 */
import { describe, expect, it } from "vitest";
import { McpUpstreamAdapter } from "../../src/adapters/mcp-upstream.js";
import { MonidAdapter } from "../../src/adapters/monid.js";
import { O11Adapter } from "../../src/adapters/o11.js";
import { PricedMcpAdapter, TOOLROUTER_MCP_RULES } from "../../src/adapters/priced-mcp.js";
import { ToolRouterAdapter } from "../../src/adapters/toolrouter.js";
import { envSetting } from "../../src/core/fsutil.js";

const REAL = envSetting("REAL_TESTS") === "1";

describe.skipIf(!REAL)("real: Monid public catalog (free, no key)", () => {
  it("finds the free sft Reddit search tool with an official $0 price", async () => {
    const a = new MonidAdapter({ id: "monid" });
    const tools = await a.searchTools("reddit search", 10);
    expect(tools.length).toBeGreaterThan(0);
    const d = await a.describeTool("sft/free/reddit/search");
    expect(d?.billing).toMatchObject({ value: "free", source: "official-live" });
    expect(d?.price.value?.usd).toBe(0);
    expect(await a.describeTool("sft/does-not-exist-tt-switch")).toBeNull();
    expect(await a.testConnection()).toMatchObject({ ok: true, details: { keyConfigured: false } });
  }, 60_000);
});

describe.skipIf(!REAL)("real: o11 public tool reference (free, no key)", () => {
  it("loads the index, ranks a query and maps a contract with a local-estimate price", async () => {
    const a = new O11Adapter({ id: "o11" });
    const t = await a.testConnection();
    expect(t.ok).toBe(true);
    expect((t.details as { tools: number }).tools).toBeGreaterThan(1000);
    const tools = await a.searchTools("facebook ads library advertiser", 5);
    expect(tools.length).toBeGreaterThan(0);
    const d = await a.describeTool("adyntel.meta-ads.library.advertiser");
    expect(d?.inputSchema).toMatchObject({ type: "object" });
    expect(["local-estimate", "unknown"]).toContain(d?.price.source);
  }, 60_000);
});

describe.skipIf(!REAL)("real: ToolRouter public catalog and MCP list (free, no key)", () => {
  it("searches and describes skills; paid skills have no price", async () => {
    const a = new ToolRouterAdapter({ id: "toolrouter" });
    const tools = await a.searchTools("screenshot", 20);
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.every((t) => t.name.includes("/"))).toBe(true);
    for (const t of tools) {
      if (t.billing.value === "paid") expect(t.price).toMatchObject({ value: null, source: "unknown" });
      if (t.billing.value === "free") expect(t.price.value?.usd).toBe(0);
    }
    const d = await a.describeTool(tools[0].name);
    expect(d?.name).toBe(tools[0].name);
    expect(await a.describeTool("no-such-tool-tt-switch/x")).toBeNull();
  }, 60_000);

  it("official MCP: tools/list works unauthenticated and the allowlist hides account/key/payment tools", async () => {
    const a = new PricedMcpAdapter({
      id: "toolrouter-mcp",
      kind: "toolrouter-mcp",
      upstream: new McpUpstreamAdapter({ id: "toolrouter-mcp", transport: { type: "http", url: "https://api.toolrouter.com/mcp" } }),
      rules: TOOLROUTER_MCP_RULES,
    });
    try {
      const names = (await a.listTools()).map((t) => t.name);
      expect(names).toEqual(expect.arrayContaining(["discover", "use_tool", "route", "credits_balance"]));
      for (const hidden of ["account_setup", "key_create", "top_up_credits"]) expect(names).not.toContain(hidden);
    } finally {
      await a.close();
    }
  }, 60_000);
});
