// Minimal upstream MCP server used by tests. Offline, free.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const server = new Server({ name: "fixture-upstream", version: "1.0.0" }, { capabilities: { tools: {} } });
const tools = [
  {
    name: "add_numbers",
    description: "Add two numbers together and return the sum.",
    inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
  },
  {
    name: "env_check",
    description: "Reports whether the FIXTURE_SECRET environment variable reached the server (never its value).",
    inputSchema: { type: "object", properties: {} },
  },
];
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const a = req.params.arguments ?? {};
  if (req.params.name === "add_numbers") return { content: [{ type: "text", text: String(Number(a.a) + Number(a.b)) }] };
  if (req.params.name === "env_check")
    return { content: [{ type: "text", text: process.env.FIXTURE_SECRET ? "FIXTURE_SECRET=set" : "FIXTURE_SECRET=missing" }] };
  return { content: [{ type: "text", text: "unknown tool" }], isError: true };
});
await server.connect(new StdioServerTransport());
