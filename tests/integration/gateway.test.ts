import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { McpUpstreamAdapter } from "../../src/adapters/mcp-upstream.js";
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
