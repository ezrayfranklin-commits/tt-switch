import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CapabilityComparison, Router } from "../core/router.js";
import { unroutableReason } from "../core/capabilities.js";
import { redactString } from "../core/redact.js";
import { STATUS_LABEL } from "../core/routing.js";
import { type RoutingStrategy, STRATEGIES } from "../core/types.js";

export const SERVER_NAME = "every-free-api";
export const SERVER_VERSION = "0.1.0";

const INSTRUCTIONS = `Every Free API gives you tools from every provider the user configured, behind four meta-tools.
Workflow: search_tools (keywords) -> describe_tool (full input schema and price) -> call_tool.
Tool ids look like "<provider>/<tool>". Paid tools with unknown price, or from providers the user has not authorized for paid calls, are blocked; the block message says what the user can run to change that. Do not retry a blocked call.
Standard capabilities (e.g. "web.search", "reddit.search", "youtube.get_transcript", "web.scrape") are the same job offered by several providers. search_tools lists matching capabilities with a price comparison. Call one with call_tool {capability, arguments, strategy?}; Every Free API picks the provider deterministically, maps arguments and output to one standard shape, and says which provider it chose and why. Pass the same request_id when retrying the same job so nothing is charged twice.`;

export const META_TOOLS = [
  {
    name: "search_tools",
    description:
      "Keyword search across all configured providers' tools. Returns tool ids, short descriptions, billing (free/paid/unknown) and listed price with its source, plus matching standard capabilities with a per-provider price comparison. Use English keywords for remote catalogs.",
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
    description:
      "Full definition of one tool (input JSON Schema, billing, price and their sources), or of a standard capability (standard input/output schema and price comparison) when given a capability id such as 'web.search'.",
    inputSchema: {
      type: "object",
      properties: { tool_id: { type: "string", description: "Id from search_tools: '<provider>/<tool>' or a capability id." } },
      required: ["tool_id"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "call_tool",
    description:
      "Call a tool by id, or a standard capability by capability id with a routing strategy. Arguments are validated against the schema. Paid calls run only if the user authorized the provider, the listed price is known and within the per-call and total budget. The result says which provider was used and why.",
    inputSchema: {
      type: "object",
      properties: {
        tool_id: { type: "string", description: "'<provider>/<tool>' for a direct call. Give this or capability." },
        capability: { type: "string", description: "Standard capability id, e.g. 'web.search'. Give this or tool_id." },
        arguments: { type: "object", description: "Arguments matching the tool's or capability's input schema.", additionalProperties: true },
        strategy: { type: "string", enum: [...STRATEGIES], description: "Capability routing: free-only, free-first, lowest-cost or manual. Default: the user's setting." },
        providers: { type: "array", items: { type: "string" }, description: "Provider ids in order, for strategy manual." },
        request_id: { type: "string", description: "Idempotency id (1-128 chars). Reuse it to retry the same job: a finished request is replayed, not re-charged." },
      },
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

/** Compact comparison table for the agent. */
export function comparisonView(c: CapabilityComparison) {
  return {
    capability: c.capability,
    title: c.title,
    side_effect: c.sideEffect,
    routable: c.routable,
    ...(c.unroutableReason ? { not_routable_because: c.unroutableReason } : {}),
    strategy: c.strategy,
    route_order: c.order,
    providers: c.candidates.map((x) => ({
      tool_id: x.toolId,
      implementation: x.implementation,
      price_usd: x.priceUsd,
      price_source: x.priceSource,
      billing: x.billing,
      status: x.status,
      status_label: STATUS_LABEL[x.status],
      ...(x.rank ? { rank: x.rank } : {}),
      ...(x.status !== "callable" ? { why: x.reason } : {}),
    })),
  };
}

function strategyArg(v: unknown): RoutingStrategy | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "string" && (STRATEGIES as readonly string[]).includes(v)) return v as RoutingStrategy;
  throw new Error(`strategy must be one of: ${STRATEGIES.join(", ")}`);
}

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
          const caps = args.provider ? [] : router.registry.match(args.query, 2);
          const capabilities = await Promise.all(caps.map(async (c) => comparisonView(await router.compare(c.id))));
          return json({
            query: args.query,
            ...(capabilities.length ? { capabilities } : {}),
            count: hits.length,
            results: hits,
            ...(Object.keys(errors).length ? { provider_errors: errors } : {}),
          });
        }
        case "describe_tool": {
          if (typeof args.tool_id !== "string") return json({ error: "tool_id is required" }, true);
          const cap = router.registry.get(args.tool_id);
          if (cap) {
            return json({
              ...comparisonView(await router.compare(cap.id)),
              description: cap.description,
              safe_retry: cap.safeRetry,
              cacheable: cap.cacheable,
              input_schema: cap.input,
              output_schema: cap.output,
              call_with: { capability: cap.id, arguments: "<input_schema>", strategy: STRATEGIES },
            });
          }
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
          const callArgs = (args.arguments && typeof args.arguments === "object" ? args.arguments : {}) as Record<string, unknown>;
          const requestId = typeof args.request_id === "string" ? args.request_id : undefined;
          let res;
          if (typeof args.capability === "string") {
            const providers = Array.isArray(args.providers) ? args.providers.filter((x): x is string => typeof x === "string") : undefined;
            res = await router.callCapability(args.capability, callArgs, { strategy: strategyArg(args.strategy), providers, requestId });
          } else if (typeof args.tool_id === "string") {
            res = router.registry.has(args.tool_id) && !args.tool_id.includes("/")
              ? await router.callCapability(args.tool_id, callArgs, { strategy: strategyArg(args.strategy), requestId })
              : await router.call(args.tool_id, callArgs, { requestId });
          } else return json({ error: "tool_id or capability is required" }, true);
          const meta: Record<string, unknown> = {};
          if (res.replayed) meta.replayed = true;
          if (res.route) {
            meta.route = {
              capability: res.route.capability,
              strategy: res.route.strategy,
              chosen: res.route.chosen ?? null,
              reason: res.route.reason,
              attempts: res.route.attempts,
              ...(res.route.mapped === false ? { note: "provider output could not be mapped; raw output returned" } : {}),
            };
          }
          if (res.costUsd) meta.cost_usd = res.costUsd;
          if (res.providerCallId) meta.provider_call_id = res.providerCallId;
          if (res.blocked) meta.blocked = true;
          if (res.blocked && res.code) meta.code = res.code;
          if (Object.keys(meta).length || !res.ok || requestId) meta.request_id = res.requestId;
          const content = [...res.content] as Array<{ type: "text"; text: string }>;
          if (Object.keys(meta).length) content.push({ type: "text", text: `[every-free-api] ${JSON.stringify(meta)}` });
          return { content, isError: !res.ok };
        }
        case "list_providers":
          return json({ providers: router.listProviders(), routing: {
              default_strategy: router.defaultStrategy,
              capabilities: router.registry.list().map((c) => ({ id: c.id, routable: unroutableReason(c) === null })),
            }, budget: router.budgetView() });
        default:
          return json({ error: `Unknown tool ${req.params.name}` }, true);
      }
    } catch (e) {
      return json({ error: redactString((e as Error).message) }, true);
    }
  });

  return server;
}
