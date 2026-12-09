import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createAdapter, getPreset, PRESETS } from "../../src/adapters/index.js";
import { McpUpstreamAdapter } from "../../src/adapters/mcp-upstream.js";
import { O11_MCP_RULES, o11PrepareArgs, PricedMcpAdapter, TOOLROUTER_MCP_RULES } from "../../src/adapters/priced-mcp.js";
import { decide } from "../../src/core/policy.js";
import type { ProviderConfig } from "../../src/core/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, "../fixtures/platform-mcp-server.mjs");

function upstream() {
  return new McpUpstreamAdapter({ id: "fx", transport: { type: "stdio", command: process.execPath, args: [fixture] } });
}

describe("official MCP wrappers (fake MCP server over stdio)", () => {
  const open: PricedMcpAdapter[] = [];
  afterEach(async () => {
    await Promise.all(open.map((a) => a.close()));
    open.length = 0;
  });

  it("toolrouter-mcp: hides account/key/payment tools and prices the rest", async () => {
    const a = new PricedMcpAdapter({ id: "trm", kind: "toolrouter-mcp", upstream: upstream(), rules: TOOLROUTER_MCP_RULES, getBalance: async () => ({ value: 1.5, source: "official-live" }) });
    open.push(a);
    const tools = await a.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["credits_balance", "discover", "use_tool"]);
    const discover = tools.find((t) => t.name === "discover")!;
    expect(discover.billing).toMatchObject({ value: "free", source: "manual" });
    expect(discover.price.value).toEqual({ usd: 0 });
    const use = tools.find((t) => t.name === "use_tool")!;
    expect(use.price).toMatchObject({ value: null, source: "unknown" });
    const base: ProviderConfig = { id: "trm", name: "x", kind: "toolrouter-mcp", enabled: true, authorization: { allowPaid: true, maxCostPerCallUsd: 1 }, createdAt: "" };
    expect(decide(base, use).allowed).toBe(false);
    expect(decide({ ...base, authorization: { allowPaid: false } }, discover).allowed).toBe(true);

    const refused = await a.callTool("key_create", {}, {});
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("not exposed");
    const ok = await a.callTool("discover", { query: "x" }, {});
    expect(ok.ok).toBe(true);
    expect(JSON.stringify(ok.content)).toContain('\\"tool\\":\\"discover\\"');
    expect(await a.getBalance()).toMatchObject({ value: 1.5 });
    expect(a.capabilities().methods).toContain("getBalance");
  });

  it("o11-mcp: passes the authorized ceiling to call as maxCostMicros", async () => {
    const a = new PricedMcpAdapter({ id: "om", kind: "o11-mcp", upstream: upstream(), rules: O11_MCP_RULES, prepareArgs: o11PrepareArgs });
    open.push(a);
    expect((await a.listTools()).map((t) => t.name).sort()).toEqual(["balance", "call"]);
    for (const hidden of ["topup", "create_api_key"]) expect((await a.callTool(hidden, {}, {})).ok).toBe(false);
    const r = await a.callTool("call", { tool: "x.y", params: {} }, { maxCostUsd: 0.02 });
    expect(JSON.parse((r.content[0] as { text: string }).text).args).toEqual({ tool: "x.y", params: {}, maxCostMicros: "20000" });
    expect(o11PrepareArgs("call", {}, {})).toEqual({ maxCostMicros: "0" });
    expect(o11PrepareArgs("balance", { a: 1 }, {})).toEqual({ a: 1 });
    expect(a.capabilities().methods).not.toContain("getBalance");
  });

  it("presets carry endpoint, auth method and signup link; factory builds every kind", () => {
    for (const kind of ["monid", "o11", "o11-mcp", "toolrouter", "toolrouter-mcp"]) {
      const p = getPreset(kind);
      expect(p.endpoint).toMatch(/^https:\/\//);
      expect(p.authMethod).toMatch(/Bearer/);
      expect(p.signupUrl).toMatch(/^https:\/\//);
      expect(p.keyEnv).toBeTruthy();
      const a = createAdapter({ id: kind, name: p.name, kind, enabled: true, authorization: { allowPaid: false }, createdAt: "", endpoint: p.endpoint });
      expect(a.kind).toBe(kind);
      for (const m of a.capabilities().methods) expect(typeof (a as unknown as Record<string, unknown>)[m]).toBe("function");
    }
    expect(new Set(PRESETS.map((p) => p.kind)).size).toBe(PRESETS.length);
  });
});
