// Fake "official platform" MCP server for PricedMcpAdapter tests. Offline, free.
// Lists allowlisted tools plus account/key/payment tools that every-free-api must hide.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const obj = { type: "object", properties: {} };
const names = ["discover", "use_tool", "credits_balance", "account_setup", "key_create", "top_up_credits", "call", "balance", "topup", "create_api_key"];
const server = new Server({ name: "fixture-platform", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: names.map((name) => ({ name, description: `fixture ${name}`, inputSchema: obj })) }));
server.setRequestHandler(CallToolRequestSchema, async (req) => ({
  content: [{ type: "text", text: JSON.stringify({ tool: req.params.name, args: req.params.arguments ?? {} }) }],
}));
await server.connect(new StdioServerTransport());
