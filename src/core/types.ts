/**
 * Core data model. Nothing here depends on adapters, the gateway or the CLI.
 */

/** Where a value (price, quota, billing status) came from. */
export type ValueSource = "official-live" | "local-estimate" | "manual" | "unknown";

export interface Sourced<T> {
  value: T | null;
  source: ValueSource;
  /** Free-text provenance, e.g. "treg catalog cost.confidence=verified". */
  note?: string;
  /** ISO date the value was checked, if known. */
  checkedAt?: string;
}

/** Whether calling a tool can cost money. */
export type Billing = "free" | "paid" | "unknown";

export interface Price {
  /** USD per unit. null when unknown. */
  usd: number | null;
  /** per_call, per_success, per_result, ... (provider vocabulary kept as-is). */
  model?: string;
  unit?: string;
  /** True if the real charge can differ from `usd` (per-result, routed, ...). */
  varies?: boolean;
}

/** Reserved for later phases; v0.1 only stores what an adapter reports. */
export interface Quota {
  remaining: number | null;
  limit: number | null;
  unit?: string;
  resetsAt?: string;
}

/** One callable tool exposed by a provider. */
export interface ToolInfo {
  /** Tool name inside its provider (e.g. "scrapecreators.reddit.search.posts"). */
  name: string;
  title?: string;
  description: string;
  /** JSON Schema for the arguments. */
  inputSchema: Record<string, unknown>;
  /** Free-form search keywords (platform, capability, ...). */
  tags?: string[];
  billing: Sourced<Billing>;
  price: Sourced<Price>;
  quota?: Sourced<Quota>;
  /** Set when the catalog lists the tool but says it cannot run now (e.g. o11 `requires_adapter`). */
  unavailable?: string;
  /** Provider-specific data the adapter needs at call time (method, path, ...). */
  meta?: Record<string, unknown>;
}

/** Methods an adapter can implement. Declared up front so the router never guesses. */
export type AdapterMethod =
  | "listTools" // full tool list, indexed locally
  | "searchTools" // remote search (catalog too big to list)
  | "describeTool"
  | "callTool"
  | "testConnection"
  | "getBalance";

export interface ProviderCapabilities {
  methods: AdapterMethod[];
  /** Default billing for tools that don't say. */
  defaultBilling: Sourced<Billing>;
}

export interface CallResult {
  ok: boolean;
  /** MCP-style content blocks returned to the agent. */
  content: Array<{ type: "text"; text: string } | Record<string, unknown>>;
  /** Actual charge reported by the provider, if any. */
  costUsd?: Sourced<number>;
  /** Provider call id for reconciliation. */
  providerCallId?: string;
  error?: string;
}

export interface TestResult {
  ok: boolean;
  message: string;
  details?: Record<string, unknown>;
}

export interface CallOptions {
  /** Hard ceiling for this call in USD; adapters that support it forward it upstream. */
  maxCostUsd?: number;
  signal?: AbortSignal;
}

/**
 * Provider Adapter interface. Every method except `capabilities` is optional and must be
 * listed in `capabilities().methods` when implemented.
 */
export interface ProviderAdapter {
  readonly id: string;
  readonly kind: string;
  capabilities(): ProviderCapabilities;
  listTools?(): Promise<ToolInfo[]>;
  searchTools?(query: string, limit: number): Promise<ToolInfo[]>;
  describeTool?(name: string): Promise<ToolInfo | null>;
  callTool?(name: string, args: Record<string, unknown>, opts: CallOptions): Promise<CallResult>;
  testConnection?(): Promise<TestResult>;
  getBalance?(): Promise<Sourced<number>>;
  close?(): Promise<void>;
}

/** Per-provider spending authorization. Default: nothing paid is allowed. */
export interface Authorization {
  allowPaid: boolean;
  /** Max USD per single call. Required for paid calls. */
  maxCostPerCallUsd?: number;
}

/** Secret reference. Secrets themselves never live in config.json. */
export type SecretRef =
  | { type: "none" }
  | { type: "env"; name: string }
  | { type: "store"; key: string };

export type UpstreamTransport =
  | { type: "stdio"; command: string; args?: string[] }
  | { type: "http"; url: string }
  | { type: "sse"; url: string };

export interface ProviderConfig {
  id: string;
  name: string;
  /** Preset/adapter kind: "mock" | "treg" | "mcp". */
  kind: string;
  enabled: boolean;
  /** Billing override set by the user (source becomes "manual"). */
  billing?: Billing;
  authorization: Authorization;
  /** Main credential (e.g. Treg token). */
  auth?: SecretRef;
  endpoint?: string;
  /** For kind "mcp". */
  transport?: UpstreamTransport;
  /** Secret store key holding env vars / headers for an upstream MCP server. */
  upstreamSecretsKey?: string;
  /** Where it came from, e.g. "claude-code:user". */
  importedFrom?: string;
  createdAt: string;
}

export interface AppConfig {
  version: 1;
  providers: ProviderConfig[];
}
