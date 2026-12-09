import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Router } from "../core/router.js";
import { redactString } from "../core/redact.js";

export const SERVER_NAME = "agent-switch";
export const SERVER_VERSION = "0.1.0";

const INSTRUCTIONS = `Agent Switch gives you tools from every provider the user configured, behind four meta-tools.
Workflow: search_tools (keywords) -> describe_tool (full input schema and price) -> call_tool.
Tool ids look like "<provider>/<tool>". Paid tools with unknown price, or from providers the user has not authorized for paid calls, are blocked; the block message says what the user can run to change that. Do not retry a blocked call.`;

export const META_TOOLS = [
  {
    name: "search_tools",
    description:
      "Keyword search across all configured providers' tools. Returns tool ids, short descriptions, billing (free/paid/unknown) and listed price with its source. Use English keywords for remote catalogs.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords describing the job, e.g. 'reddit search posts'." },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
        provider: { type: "string", description: "Optional provider id to search only that provider." },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "describe_tool",
    description: "Full definition of one tool: input JSON Schema, billing, price and their sources.",
    inputSchema: {
      type: "object",
      properties: { tool_id: { type: "string", description: "Id from search_tools, '<provider>/<tool>'." } },
      required: ["tool_id"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "call_tool",
    description:
      "Call a tool by id. Arguments are validated against the tool's schema. Paid calls run only if the user authorized the provider and the listed price is known and within the per-call limit.",
    inputSchema: {
      type: "object",
      properties: {
        tool_id: { type: "string" },
        arguments: { type: "object", description: "Arguments matching the tool's input schema.", additionalProperties: true },
      },
      required: ["tool_id"],
    },
    annotations: { openWorldHint: true },
  },
  {
    name: "list_providers",
    description: "Configured providers, their supported methods, billing defaults and spending authorization.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
] as const;

function json(data: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }], isError };
}

export function createGatewayServer(router: Router): Server {
  const server = new Server({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: META_TOOLS.map((t) => ({ ...t })) }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    try {
      switch (req.params.name) {
        case "search_tools": {
          if (typeof args.query !== "string" || !args.query.trim()) return json({ error: "query is required" }, true);
          const { hits, errors } = await router.search(args.query, {
            limit: typeof args.limit === "number" ? args.limit : undefined,
            provider: typeof args.provider === "string" ? args.provider : undefined,
          });
          return json({ query: args.query, count: hits.length, results: hits, ...(Object.keys(errors).length ? { provider_errors: errors } : {}) });
        }
        case "describe_tool": {
          if (typeof args.tool_id !== "string") return json({ error: "tool_id is required" }, true);
          const { provider, tool } = await router.describe(args.tool_id);
          return json({
            id: `${provider.id}/${tool.name}`,
            title: tool.title,
            description: tool.description,
            input_schema: tool.inputSchema,
            billing: provider.billing ? { value: provider.billing, source: "manual" } : tool.billing,
            price: tool.price,
            paid_calls_authorized: provider.authorization.allowPaid,
            max_cost_per_call_usd: provider.authorization.maxCostPerCallUsd ?? null,
          });
        }
        case "call_tool": {
          if (typeof args.tool_id !== "string") return json({ error: "tool_id is required" }, true);
          const callArgs = (args.arguments && typeof args.arguments === "object" ? args.arguments : {}) as Record<string, unknown>;
          const res = await router.call(args.tool_id, callArgs);
          const meta: Record<string, unknown> = {};
          if (res.costUsd) meta.cost_usd = res.costUsd;
          if (res.providerCallId) meta.provider_call_id = res.providerCallId;
          if (res.blocked) meta.blocked = true;
          const content = [...res.content] as Array<{ type: "text"; text: string }>;
          if (Object.keys(meta).length) content.push({ type: "text", text: `[agent-switch] ${JSON.stringify(meta)}` });
          return { content, isError: !res.ok };
        }
        case "list_providers":
          return json({ providers: router.listProviders() });
        default:
          return json({ error: `Unknown tool ${req.params.name}` }, true);
      }
    } catch (e) {
      return json({ error: redactString((e as Error).message) }, true);
    }
  });

  return server;
}
