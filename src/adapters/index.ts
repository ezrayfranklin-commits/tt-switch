import { getSecretBundle, resolveSecret } from "../core/config.js";
import type { ProviderAdapter, ProviderConfig, UpstreamTransport } from "../core/types.js";
import { McpUpstreamAdapter } from "./mcp-upstream.js";
import { MockAdapter } from "./mock.js";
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
    kind: "mcp",
    defaultId: "mcp",
    name: "MCP server",
    description: "Any MCP server (stdio command, Streamable HTTP or SSE URL).",
    authMethod: "env vars (stdio) or HTTP headers, stored in ~/.agent-switch/secrets.json",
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

/** Build an adapter from config. Secrets are resolved here, at runtime only. */
export function createAdapter(cfg: ProviderConfig): ProviderAdapter {
  switch (cfg.kind) {
    case "mock":
      return new MockAdapter(cfg.id);
    case "treg":
      return new TregAdapter({ id: cfg.id, baseUrl: cfg.endpoint, token: resolveSecret(cfg.auth) });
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
