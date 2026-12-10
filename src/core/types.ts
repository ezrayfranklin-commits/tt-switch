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
  /**
   * For failed calls: what happened upstream.
   *  - not_sent: refused before anything ran (no key, local/provider pre-check, cost ceiling). Never charged.
   *  - failed:   ran and definitely failed.
   *  - unknown:  may still be running or may have run (timeout, pending receipt). Default when unset.
   */
  state?: "not_sent" | "failed" | "unknown";
  /** Provider says this request must not be retried elsewhere (e.g. Treg 451). */
  noFailover?: boolean;
}

/**
 * Structured connection-test outcome (design 0001 §6.2):
 *  - ok:             reachable and, where the provider has a free check, the key was accepted;
 *  - warning_no_key: reachable, but no key is configured, so calls will fail;
 *  - auth_failed:    the provider rejected the key (HTTP 401/403);
 *  - network_error:  the provider could not be reached or answered with an error.
 */
export type TestStatus = "ok" | "warning_no_key" | "auth_failed" | "network_error";

export interface TestResult {
  ok: boolean;
  status: TestStatus;
  /** True when the key itself was verified with a free authenticated request. */
  keyChecked: boolean;
  /** Balance read during the test, when the provider has a free balance endpoint. */
  balanceUsd?: number | null;
  message: string;
  details?: Record<string, unknown>;
}

export interface CallOptions {
  /** Hard ceiling for this call in USD; adapters that support it forward it upstream. */
  maxCostUsd?: number;
  signal?: AbortSignal;
  /** Idempotency key; adapters forward it in the provider's native field so a replay is not charged twice. */
  idempotencyKey?: string;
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
  /** False when calls need a key that is not configured. Omitted = no key needed. */
  hasCredentials?(): boolean;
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
  | { type: "stdio"; command: string; args?: string[]; cwd?: string }
  | { type: "http"; url: string }
  | { type: "sse"; url: string };

/**
 * Per-tool switch set by the user (design 0001 §6.3). Disabled tools are hidden from search and their
 * calls are refused with `disabled_by_user`.
 *  - all:       every tool is on (`tools` is ignored);
 *  - allowlist: only the listed tools are on;
 *  - denylist:  the listed tools are off.
 */
export type ToolPolicyMode = "all" | "allowlist" | "denylist";
export const TOOL_POLICY_MODES = ["all", "allowlist", "denylist"] as const;

export interface ToolPolicy {
  mode: ToolPolicyMode;
  tools: string[];
}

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
  /** Per-tool on/off rules. Missing = every tool on. */
  toolPolicy?: ToolPolicy;
  /** Free-text note shown under the name in the desktop app (e.g. "company account"). */
  notes?: string;
  /** Website link shown on the provider card. Missing = the preset's homepage. */
  website?: string;
  createdAt: string;
}

/** Deterministic routing strategies for standard capabilities (ADR-0002). */
export const STRATEGIES = ["free-only", "free-first", "lowest-cost", "manual"] as const;
export type RoutingStrategy = (typeof STRATEGIES)[number];

export interface RoutingSettings {
  /** Default strategy. Default: free-first. */
  strategy?: RoutingStrategy;
  /** Provider preference order (ids). Used by free-first, manual and as a tie-breaker. Default: config order. */
  providerOrder?: string[];
  /** Max providers tried for one read-only capability call. Default 3. */
  maxAttempts?: number;
}

export interface BudgetSettings {
  /** Global per-call ceiling in USD, applied on top of each provider's own limit. */
  maxPerCallUsd?: number;
  /** Total spend cap in USD over `window`. Calls whose listed price would exceed it are blocked. */
  maxTotalUsd?: number;
  /** Window for maxTotalUsd. Default: month. */
  window?: "day" | "month" | "all";
}

export interface AppConfig {
  version: 1;
  providers: ProviderConfig[];
  routing?: RoutingSettings;
  budget?: BudgetSettings;
}
