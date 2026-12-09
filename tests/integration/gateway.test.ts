import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { McpUpstreamAdapter } from "../../src/adapters/mcp-upstream.js";
import { type Capability, CapabilityRegistry } from "../../src/core/capabilities.js";
import { MockAdapter } from "../../src/adapters/mock.js";
import { clearRegisteredSecrets } from "../../src/core/redact.js";
import { Router } from "../../src/core/router.js";
import { Storage } from "../../src/core/storage.js";
import type { ProviderConfig } from "../../src/core/types.js";
import { createGatewayServer } from "../../src/gateway/server.js";

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/upstream-server.mjs");
const SECRET = "fixture-secret-value-987";

function upstream(id = "fixture") {
  return new McpUpstreamAdapter({
    id,
    transport: { type: "stdio", command: process.execPath, args: [FIXTURE] },
    env: { FIXTURE_SECRET: SECRET },
  });
}
const pcfg = (id: string, kind: string, over: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id,
  name: id,
  kind,
  enabled: true,
  authorization: { allowPaid: false },
  createdAt: "",
  ...over,
});

describe("generic MCP upstream adapter (real stdio subprocess, offline fixture)", () => {
  afterEach(() => clearRegisteredSecrets());

  it("lists tools with billing unknown by default", async () => {
    const a = upstream();
    const tools = await a.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["add_numbers", "env_check"]);
    expect(tools[0].billing.value).toBe("unknown");
    await a.close();
  });

  it("calls tools and passes env secrets to the subprocess", async () => {
    const a = upstream();
    expect((await a.callTool("add_numbers", { a: 2, b: 3 }, {})).content[0]).toEqual({ type: "text", text: "5" });
    expect((await a.callTool("env_check", {}, {})).content[0]).toEqual({ type: "text", text: "FIXTURE_SECRET=set" });
    await a.close();
  });

  it("connection test reports tool count and closes", async () => {
    const r = await upstream().testConnection();
    expect(r).toMatchObject({ ok: true, message: "connected, 2 tools" });
  });

  it("connection test fails cleanly for a missing command", async () => {
    const a = new McpUpstreamAdapter({ id: "bad", transport: { type: "stdio", command: "/nonexistent/agent-switch-test-bin" }, connectTimeoutMs: 5000 });
    const r = await a.testConnection();
    expect(r.ok).toBe(false);
  });
});

describe("gateway end to end (MCP client -> gateway -> mock + upstream MCP)", () => {
  let dir: string;
  let storage: Storage;
  let router: Router;
  let client: Client;
  let mock: MockAdapter;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "as-gw-"));
    storage = new Storage(path.join(dir, "db.sqlite"));
    mock = new MockAdapter("mock");
    router = new Router(storage, [
      { config: pcfg("mock", "mock"), adapter: mock },
      { config: pcfg("fixture", "mcp", { billing: "free" }), adapter: upstream() },
      { config: pcfg("fixture2", "mcp"), adapter: upstream("fixture2") }, // billing unknown
    ]);
    const server = createGatewayServer(router);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    client = new Client({ name: "test", version: "0" });
    await client.connect(ct);
  });
  afterAll(async () => {
    await client.close();
    await router.close();
    storage.close();
    fs.rmSync(dir, { recursive: true, force: true });
    clearRegisteredSecrets();
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    return { text: r.content.map((c) => c.text).join("\n"), isError: Boolean(r.isError) };
  };

  it("exposes exactly the four meta-tools and instructions", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["call_tool", "describe_tool", "list_providers", "search_tools"]);
    expect(client.getInstructions()).toMatch(/search_tools/);
  });

  it("list_providers", async () => {
    const r = JSON.parse((await call("list_providers", {})).text);
    expect(r.providers.map((p: { id: string }) => p.id)).toEqual(["mock", "fixture", "fixture2"]);
  });

  it("search_tools finds tools across providers", async () => {
    const r = JSON.parse((await call("search_tools", { query: "add numbers sum" })).text);
    expect(r.results.map((h: { id: string }) => h.id)).toEqual(expect.arrayContaining(["fixture/add_numbers", "fixture2/add_numbers"]));
    const w = JSON.parse((await call("search_tools", { query: "weather", provider: "mock" })).text);
    expect(w.results[0].id).toBe("mock/weather.lookup");
  });

  it("describe_tool returns schema and the manual billing override", async () => {
    const r = JSON.parse((await call("describe_tool", { tool_id: "fixture/add_numbers" })).text);
    expect(r.input_schema.required).toEqual(["a", "b"]);
    expect(r.billing).toEqual({ value: "free", source: "manual" });
  });

  it("call_tool proxies to the upstream MCP server", async () => {
    expect(await call("call_tool", { tool_id: "fixture/add_numbers", arguments: { a: 40, b: 2 } })).toEqual({ text: "42", isError: false });
  });

  it("call_tool blocks unknown billing and paid tools by default", async () => {
    const u = await call("call_tool", { tool_id: "fixture2/add_numbers", arguments: { a: 1, b: 1 } });
    expect(u.isError).toBe(true);
    expect(u.text).toMatch(/billing for fixture2\/add_numbers is unknown/);
    const p = await call("call_tool", { tool_id: "mock/image.generate", arguments: { prompt: "x" } });
    expect(p.isError).toBe(true);
    expect(p.text).toMatch(/--allow-paid/);
    expect(mock.calls).toHaveLength(0);
  });

  it("call_tool rejects invalid arguments and unknown ids", async () => {
    expect((await call("call_tool", { tool_id: "fixture/add_numbers", arguments: { a: "x" } })).isError).toBe(true);
    expect((await call("call_tool", { tool_id: "ghost/tool" })).isError).toBe(true);
    expect((await call("describe_tool", {})).isError).toBe(true);
  });

  it("secrets never reach the call log", () => {
    const all = JSON.stringify(storage.recentCalls(100));
    expect(all).not.toContain(SECRET);
  });
});

describe("gateway: standard capabilities (offline, mock provider)", () => {
  const WEATHER: Capability = {
    id: "weather.current",
    version: 1,
    title: "Current weather",
    description: "Current weather for a city",
    keywords: ["weather", "forecast"],
    sideEffect: false,
    safeRetry: true,
    cacheable: true,
    input: { type: "object", properties: { city: { type: "string" } }, required: ["city"], additionalProperties: false },
    output: { type: "object", properties: { city: { type: "string" }, temp_c: { type: "number" } }, required: ["city", "temp_c"] },
    implementations: [
      {
        id: "mockweather",
        upstream: "mock",
        params: { city: "city" },
        output: { city: "city", temp_c: "tempC" },
        providers: { mock: { tool: "weather.lookup", verification: "contract+example", evidence: "test" } },
      },
    ],
  };
  let dir: string;
  let storage: Storage;
  let router: Router;
  let client: Client;
  let mock: MockAdapter;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "as-gw-cap-"));
    storage = new Storage(path.join(dir, "db.sqlite"));
    mock = new MockAdapter("mock");
    router = new Router(storage, [{ config: pcfg("mock", "mock"), adapter: mock }], () => {}, { registry: new CapabilityRegistry([WEATHER]) });
    const server = createGatewayServer(router);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    client = new Client({ name: "test", version: "0" });
    await client.connect(ct);
  });
  afterAll(async () => {
    await client.close();
    await router.close();
    storage.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    return { texts: r.content.map((c) => c.text), isError: Boolean(r.isError) };
  };

  it("search_tools returns a per-capability price comparison next to native hits", async () => {
    const r = JSON.parse((await call("search_tools", { query: "weather" })).texts[0]);
    expect(r.capabilities[0]).toMatchObject({ capability: "weather.current", route_order: ["mock/weather.lookup"] });
    expect(r.capabilities[0].providers[0]).toMatchObject({ tool_id: "mock/weather.lookup", price_usd: 0, status: "callable", rank: 1 });
    expect(r.results.map((h: { id: string }) => h.id)).toContain("mock/weather.lookup");
  });

  it("describe_tool accepts a capability id", async () => {
    const r = JSON.parse((await call("describe_tool", { tool_id: "weather.current" })).texts[0]);
    expect(r.input_schema.required).toEqual(["city"]);
    expect(r.output_schema.required).toEqual(["city", "temp_c"]);
    expect(r.providers).toHaveLength(1);
  });

  it("call_tool with a capability maps input/output and reports the chosen provider and why", async () => {
    const r = await call("call_tool", { capability: "weather.current", arguments: { city: "Paris" }, strategy: "free-only", request_id: "gw-1" });
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.texts[0])).toEqual({ city: "Paris", temp_c: 21 });
    const meta = JSON.parse(r.texts[1].replace("[agent-switch] ", ""));
    expect(meta.request_id).toBe("gw-1");
    expect(meta.route.chosen.tool_id ?? meta.route.chosen.toolId).toBe("mock/weather.lookup");
    expect(meta.route.reason).toMatch(/Free Only/);
    const again = await call("call_tool", { capability: "weather.current", arguments: { city: "Paris" }, request_id: "gw-1" });
    expect(JSON.parse(again.texts[1].replace("[agent-switch] ", "")).replayed).toBe(true);
    expect(mock.calls).toHaveLength(1);
  });

  it("native call_tool still works and rejects bad strategies", async () => {
    expect((await call("call_tool", { tool_id: "mock/echo", arguments: { text: "hi" } })).isError).toBe(false);
    expect((await call("call_tool", { capability: "weather.current", arguments: { city: "x" }, strategy: "cheapest" })).isError).toBe(true);
    expect((await call("call_tool", {})).isError).toBe(true);
  });
});
