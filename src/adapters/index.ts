import { getSecretBundle, resolveSecret } from "../core/config.js";
import type { ProviderAdapter, ProviderConfig, UpstreamTransport } from "../core/types.js";
import { McpUpstreamAdapter } from "./mcp-upstream.js";
import { MockAdapter } from "./mock.js";
import { MonidAdapter } from "./monid.js";
import { O11Adapter } from "./o11.js";
import { O11_MCP_RULES, o11PrepareArgs, PricedMcpAdapter, TOOLROUTER_MCP_RULES } from "./priced-mcp.js";
import { ToolRouterAdapter } from "./toolrouter.js";
import { TregAdapter } from "./treg.js";

export interface Preset {
  kind: string;
  defaultId: string;
  name: string;
  description: string;
  endpoint?: string;
  /** How the credential is sent. */
  authMethod: string;
  /** Suggested env var for the credential. */
  keyEnv?: string;
  /** Where to get a key. */
  signupUrl?: string;
  docsUrl?: string;
}

export const PRESETS: Preset[] = [
  {
    kind: "mock",
    defaultId: "mock",
    name: "Mock",
    description: "Offline test provider with free and paid fake tools.",
    authMethod: "none",
  },
  {
    kind: "treg",
    defaultId: "treg",
    name: "Treg",
    description: "Tool gateway: thousands of paid data/API endpoints behind one token.",
    endpoint: "https://treg.to",
    authMethod: "header X-Treg-Token (org-scoped token recommended)",
    keyEnv: "TREG_TOKEN",
    signupUrl: "https://treg.to",
    docsUrl: "https://treg.to/llms.txt",
  },
  {
    kind: "monid",
    defaultId: "monid",
    name: "Monid",
    description: "4,400+ data/API endpoints, per-endpoint USD prices, free 'sft' tools. Search is free without a key.",
    endpoint: "https://api.monid.ai",
    authMethod: "header Authorization: Bearer <Monid API key>",
    keyEnv: "MONID_API_KEY",
    signupUrl: "https://monid.ai",
    docsUrl: "https://monid.ai/docs/llms.txt",
  },
  {
    kind: "o11",
    defaultId: "o11",
    name: "o11",
    description: "8,000+ provider tools paid from a card with spending limits. Search uses the free public tool reference.",
    endpoint: "https://go.o11.ai",
    authMethod: "header Authorization: Bearer <o11 card API key>",
    keyEnv: "O11_API_KEY",
    signupUrl: "https://go.o11.ai/connect",
    docsUrl: "https://docs.o11.ai/http-api/",
  },
  {
    kind: "o11-mcp",
    defaultId: "o11-mcp",
    name: "o11 (official MCP)",
    description: "o11's remote MCP server with an allowlist of read tools plus `call`; balance via the HTTP API.",
    endpoint: "https://go.o11.ai/mcp",
    authMethod: "header Authorization: Bearer <o11 card API key> (OAuth not supported here)",
    keyEnv: "O11_API_KEY",
    signupUrl: "https://go.o11.ai/connect",
    docsUrl: "https://docs.o11.ai/mcp/",
  },
  {
    kind: "toolrouter",
    defaultId: "toolrouter",
    name: "ToolRouter",
    description: "430 tools / 1,800+ skills. Free skills run; paid skills have no listed price, so Every Free API blocks them.",
    endpoint: "https://api.toolrouter.com",
    authMethod: "header Authorization: Bearer tr_live_...",
    keyEnv: "TOOLROUTER_API_KEY",
    signupUrl: "https://toolrouter.com/dashboard/api-keys",
    docsUrl: "https://toolrouter.com/docs/api-reference",
  },
  {
    kind: "toolrouter-mcp",
    defaultId: "toolrouter-mcp",
    name: "ToolRouter (official MCP)",
    description: "ToolRouter's hosted MCP server with an allowlist (discover, use_tool, route, credits, jobs); balance via REST.",
    endpoint: "https://api.toolrouter.com/mcp",
    authMethod: "header Authorization: Bearer tr_live_...",
    keyEnv: "TOOLROUTER_API_KEY",
    signupUrl: "https://toolrouter.com/dashboard/api-keys",
    docsUrl: "https://toolrouter.com/docs/integration",
  },
  {
    kind: "mcp",
    defaultId: "mcp",
    name: "MCP server",
    description: "Any MCP server (stdio command, Streamable HTTP or SSE URL).",
    authMethod: "env vars (stdio) or HTTP headers, stored in ~/.every-free-api/secrets.json",
    docsUrl: "https://modelcontextprotocol.io",
  },
];

export function getPreset(kind: string): Preset {
  const p = PRESETS.find((x) => x.kind === kind);
  if (!p) throw new Error(`Unknown preset "${kind}". Available: ${PRESETS.map((x) => x.kind).join(", ")}`);
  return p;
}

/** Claude Code-style `${VAR}` / `${VAR:-default}` expansion, applied at runtime only. */
export function expandEnv(s: string, env: NodeJS.ProcessEnv = process.env): string {
  return s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name: string, def?: string) => env[name] ?? def ?? "");
}

function expandMap(m: Record<string, string> | undefined): Record<string, string> | undefined {
  return m && Object.fromEntries(Object.entries(m).map(([k, v]) => [k, expandEnv(v)]));
}

function expandTransport(t: UpstreamTransport): UpstreamTransport {
  if (t.type === "stdio") return { type: "stdio", command: expandEnv(t.command), args: (t.args ?? []).map((a) => expandEnv(a)) };
  return { ...t, url: expandEnv(t.url) };
}

/** Official platform MCP server = generic MCP upstream + allowlist/prices + REST balance. */
function createPricedMcp(cfg: ProviderConfig): ProviderAdapter {
  const preset = getPreset(cfg.kind);
  const url = expandEnv(cfg.endpoint ?? preset.endpoint!);
  const key = resolveSecret(cfg.auth);
  const restBase = new URL(url).origin;
  const headers: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
  if (cfg.kind === "o11-mcp") {
    // List every operation as its own tool so the allowlist can match by name.
    headers["x-o11-tools"] = "all";
    const rest = new O11Adapter({ id: cfg.id, baseUrl: restBase, apiKey: key });
    return new PricedMcpAdapter({
      id: cfg.id,
      kind: cfg.kind,
      upstream: new McpUpstreamAdapter({ id: cfg.id, transport: { type: "http", url }, headers }),
      rules: O11_MCP_RULES,
      getBalance: () => rest.getBalance(),
      prepareArgs: o11PrepareArgs,
    });
  }
  const rest = new ToolRouterAdapter({ id: cfg.id, baseUrl: restBase, apiKey: key });
  return new PricedMcpAdapter({
    id: cfg.id,
    kind: cfg.kind,
    upstream: new McpUpstreamAdapter({ id: cfg.id, transport: { type: "http", url }, headers }),
    rules: TOOLROUTER_MCP_RULES,
    getBalance: () => rest.getBalance(),
  });
}

/** Build an adapter from config. Secrets are resolved here, at runtime only. */
export function createAdapter(cfg: ProviderConfig): ProviderAdapter {
  switch (cfg.kind) {
    case "mock":
      return new MockAdapter(cfg.id);
    case "treg":
      return new TregAdapter({ id: cfg.id, baseUrl: cfg.endpoint, token: resolveSecret(cfg.auth) });
    case "monid":
      return new MonidAdapter({ id: cfg.id, baseUrl: cfg.endpoint, apiKey: resolveSecret(cfg.auth) });
    case "o11":
      return new O11Adapter({ id: cfg.id, baseUrl: cfg.endpoint, apiKey: resolveSecret(cfg.auth) });
    case "toolrouter":
      return new ToolRouterAdapter({ id: cfg.id, baseUrl: cfg.endpoint, apiKey: resolveSecret(cfg.auth) });
    case "o11-mcp":
    case "toolrouter-mcp":
      return createPricedMcp(cfg);
    case "mcp": {
      if (!cfg.transport) throw new Error(`Provider ${cfg.id} has no transport`);
      const bundle = getSecretBundle(cfg.upstreamSecretsKey);
      return new McpUpstreamAdapter({
        id: cfg.id,
        transport: expandTransport(cfg.transport),
        env: expandMap(bundle.env),
        headers: expandMap(bundle.headers),
        billing: cfg.billing ? { value: cfg.billing, source: "manual" } : undefined,
      });
    }
    default:
      throw new Error(`Unknown provider kind "${cfg.kind}" for ${cfg.id}`);
  }
}
