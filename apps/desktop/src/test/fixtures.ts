import type {
  CallLog,
  ConfigImportResult,
  LogsSummary,
  BudgetView,
  ClientStatus,
  ImportReport,
  ProviderPreset,
  ProviderStatus,
  ProviderTools,
  RouteResult,
  StrategySettings,
  ToolDetail,
} from "@/lib/api"

export const providers: ProviderStatus[] = [
  {
    id: "mock",
    name: "Mock",
    kind: "mock",
    enabled: true,
    billing: "default",
    paidAllowed: false,
    maxCostPerCallUsd: null,
    needsKey: false,
    hasKey: null,
    keyRef: "none",
    keySource: "none",
    keyEnvName: null,
    keyHint: null,
    signupUrl: null,
    endpoint: null,
    canTest: true,
    canBalance: false,
    methods: ["listTools", "testConnection"],
    importedFrom: null,
  },
  {
    id: "treg",
    name: "Treg",
    kind: "treg",
    enabled: true,
    billing: "paid",
    paidAllowed: true,
    maxCostPerCallUsd: 0.05,
    needsKey: true,
    hasKey: false,
    keyRef: "env:TREG_TOKEN (not set)",
    keySource: "env",
    keyEnvName: "TREG_TOKEN",
    keyHint: null,
    signupUrl: "https://treg.to",
    endpoint: "https://treg.to",
    canTest: true,
    canBalance: true,
    methods: ["searchTools", "testConnection", "getBalance"],
    importedFrom: null,
  },
  {
    id: "monid",
    name: "Monid",
    kind: "monid",
    enabled: true,
    billing: "default",
    paidAllowed: false,
    maxCostPerCallUsd: null,
    needsKey: true,
    hasKey: true,
    keyRef: "stored",
    keySource: "store",
    keyEnvName: "MONID_API_KEY",
    keyHint: "••••7f2a",
    signupUrl: "https://monid.ai",
    endpoint: "https://api.monid.ai",
    canTest: true,
    canBalance: true,
    methods: ["searchTools", "testConnection", "getBalance"],
    importedFrom: null,
  },
  {
    id: "fs",
    name: "fs",
    kind: "mcp",
    enabled: false,
    billing: "default",
    paidAllowed: false,
    maxCostPerCallUsd: null,
    needsKey: false,
    hasKey: null,
    keyRef: "none",
    keySource: "none",
    keyEnvName: null,
    keyHint: null,
    signupUrl: null,
    endpoint: "stdio: npx -y server-filesystem",
    canTest: true,
    canBalance: false,
    methods: ["listTools", "testConnection"],
    importedFrom: "claude-code:user:fs",
  },
]

export const presets: ProviderPreset[] = [
  { kind: "mock", defaultId: "mock", name: "Mock", description: "Offline fake data", authMethod: "none" },
  { kind: "treg", defaultId: "treg", name: "Treg", description: "Tool gateway", endpoint: "https://treg.to", authMethod: "header", keyEnv: "TREG_TOKEN", signupUrl: "https://treg.to" },
  { kind: "monid", defaultId: "monid", name: "Monid", description: "Data APIs", endpoint: "https://api.monid.ai", authMethod: "bearer", keyEnv: "MONID_API_KEY", signupUrl: "https://monid.ai" },
  { kind: "o11", defaultId: "o11", name: "o11", description: "Tools", authMethod: "bearer", keyEnv: "O11_API_KEY", signupUrl: "https://go.o11.ai/connect" },
  { kind: "toolrouter", defaultId: "toolrouter", name: "ToolRouter", description: "Tools", authMethod: "bearer", keyEnv: "TOOLROUTER_API_KEY", signupUrl: "https://toolrouter.com/dashboard/api-keys" },
  { kind: "mcp", defaultId: "mcp", name: "MCP server", description: "Any MCP server", authMethod: "none" },
  { kind: "o11-mcp", defaultId: "o11-mcp", name: "o11 (official MCP)", description: "o11 MCP", authMethod: "bearer", keyEnv: "O11_API_KEY", signupUrl: "https://go.o11.ai/connect" },
  { kind: "toolrouter-mcp", defaultId: "toolrouter-mcp", name: "ToolRouter (official MCP)", description: "ToolRouter MCP", authMethod: "bearer", keyEnv: "TOOLROUTER_API_KEY" },
]

export const claudeImport: ImportReport = {
  client: "claude",
  dryRun: true,
  file: "/Users/x/.claude.json",
  markedFree: false,
  imported: [
    { id: "fs", name: "fs", from: "claude-code:user:fs", transport: "stdio" },
    { id: "web", name: "web", from: "claude-code:user:web", transport: "http" },
  ],
  skipped: [{ name: "tt-switch", reason: "this is TT Switch itself (or an old name: Every Free API, Agent Switch)" }],
}

export const codexBackups = ["/tmp/as/backups/codex-config.toml.2026-12-09T10-00-02Z.bak", "/tmp/as/backups/codex-config.toml.2026-12-09T09-00-01Z.bak"]

export const clients: ClientStatus[] = [
  { id: "claude", label: "Claude Code", supported: true, checkCommand: "claude mcp list", file: "/tmp/claude/.claude.json", configDirExists: true, installed: false, entry: null, legacy: ["every-free-api"], backups: 0, error: null },
  {
    id: "codex",
    label: "Codex",
    supported: true,
    checkCommand: "codex mcp list",
    file: "/tmp/codex/config.toml",
    configDirExists: true,
    installed: true,
    entry: { type: "stdio", command: "/opt/homebrew/bin/node", args: ["/repo/dist/cli/index.js", "serve"] },
    backups: 2,
    error: null,
  },
  { id: "pi", label: "Pi", supported: true, checkCommand: "pi mcp list", file: "/tmp/pi-agent/mcp.json", configDirExists: false, installed: false, entry: null, backups: 0, error: null },
]

export const budget: BudgetView = { maxPerCallUsd: null, maxTotalUsd: 5, window: "month", spentUsd: 0.04, remainingUsd: 4.96 }

export const strategy: StrategySettings = {
  strategy: "free-first",
  isDefault: true,
  providerOrder: [],
  maxAttempts: 3,
  strategies: ["free-only", "free-first", "lowest-cost", "manual"],
}

export const route: RouteResult = {
  capability: "demo.weather",
  title: "Weather",
  routable: true,
  strategy: "free-first",
  order: ["mock/weather.lookup"],
  budget,
  chosen: "mock/weather.lookup",
  explanation: "Picked mock/weather.lookup: free tool, first in free-first order.",
  statusLabels: { callable: "可调用 callable", paid_not_authorized: "未授权付费 paid not authorized" },
  candidates: [
    { implementation: "a", provider: "mock", providerKind: "mock", tool: "weather.lookup", toolId: "mock/weather.lookup", billing: "free", priceUsd: 0, priceSource: "manual", hasKey: true, status: "callable", reason: "free", rank: 1 },
    { implementation: "b", provider: "mock-paid", providerKind: "mock", tool: "image.generate", toolId: "mock-paid/image.generate", billing: "paid", priceUsd: 0.04, priceSource: "manual", hasKey: true, status: "paid_not_authorized", reason: "paid calls are not authorized for mock-paid" },
  ],
}

/** Route where the only candidate lacks a key: the 「去填 Key」 case. */
export const routeNeedsKey: RouteResult = {
  capability: "reddit.search",
  title: "Reddit search",
  routable: true,
  strategy: "free-first",
  order: [],
  budget,
  chosen: null,
  explanation: "No callable candidate.",
  statusLabels: {},
  candidates: [
    { implementation: "t", provider: "treg", providerKind: "treg", tool: "reddit_search", toolId: "treg/reddit_search", billing: "paid", priceUsd: 0.002, priceSource: "official-live", hasKey: false, status: "needs_key", reason: "no key: set TREG_TOKEN" },
    { implementation: "m", provider: "monid", providerKind: "monid", tool: "reddit.search", toolId: "monid/reddit.search", billing: "paid", priceUsd: 0.003, priceSource: "local-estimate", hasKey: true, status: "paid_not_authorized", reason: "paid calls not authorized" },
  ],
}

/** The same route after the Treg key was saved. */
export const routeKeyed: RouteResult = {
  ...routeNeedsKey,
  order: ["treg/reddit_search"],
  chosen: "treg/reddit_search",
  candidates: [{ ...routeNeedsKey.candidates[0], hasKey: true, status: "callable", reason: "ok", rank: 1 }, routeNeedsKey.candidates[1]],
}

export const mockTools: ProviderTools = {
  provider: "mock",
  source: "local-index",
  total: 3,
  toolPolicy: { mode: "denylist", tools: ["image.generate"] },
  error: null,
  tools: [
    { id: "mock/echo", name: "echo", title: "Echo text", description: "Returns the given text unchanged.", billing: "free", priceUsd: 0, priceSource: "manual", enabled: true },
    { id: "mock/weather.lookup", name: "weather.lookup", title: "Weather lookup", description: "Fake weather.", billing: "free", priceUsd: 0, priceSource: "manual", enabled: true },
    { id: "mock/image.generate", name: "image.generate", title: "Generate image", description: "Paid fake.", billing: "paid", priceUsd: 0.04, priceSource: "manual", enabled: false },
  ],
}

export const echoDetail: ToolDetail = {
  id: "mock/echo",
  provider: "mock",
  name: "echo",
  title: "Echo text",
  description: "Returns the given text unchanged.",
  billing: "free",
  billingSource: "manual",
  priceUsd: 0,
  priceSource: "manual",
  priceModel: "per_call",
  inputSchema: { type: "object", properties: { text: { type: "string", description: "Text to echo" } }, required: ["text"] },
  enabled: true,
  unavailable: null,
}

export const paidDetail: ToolDetail = {
  ...echoDetail,
  id: "mock/image.generate",
  name: "image.generate",
  title: "Generate image",
  billing: "paid",
  priceUsd: 0.04,
  inputSchema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
}

const at = (iso: string) => new Date(iso).toISOString()

/** Three log rows: a paid success, a needs-key block and a failure. Newest first, like `logs --json`. */
export const logs: CallLog[] = [
  { id: 3, ts: at("2026-12-10T10:00:00Z"), provider: "treg", tool: "x.search", status: "blocked", reason: "lookup: needs_key: no key", cost_usd: null, cost_source: null, duration_ms: null, request_id: "req-3", attempt: 1, code: "needs_key" },
  { id: 2, ts: at("2026-12-10T09:00:00Z"), provider: "mock", tool: "image.generate", status: "ok", reason: null, cost_usd: 0.04, cost_source: "manual", duration_ms: 12, request_id: "req-2", attempt: 2, code: null },
  { id: 1, ts: at("2026-12-09T09:00:00Z"), provider: "mock", tool: "echo", status: "error", reason: "bad args", cost_usd: null, cost_source: null, duration_ms: 3, request_id: null, attempt: null, code: null },
]

export const logsSummary: LogsSummary = {
  window: "month",
  totalCalls: 3,
  okCalls: 1,
  errorCalls: 1,
  blockedCalls: 1,
  freeCalls: 2,
  paidCalls: 1,
  totalCostUsd: 0.04,
  byProvider: [
    { provider: "mock", calls: 2, costUsd: 0.04 },
    { provider: "treg", calls: 1, costUsd: 0 },
  ],
  byDay: [
    { day: "2026-12-09", ok: 0, error: 1, blocked: 0, costUsd: 0 },
    { day: "2026-12-10", ok: 1, error: 0, blocked: 1, costUsd: 0.04 },
  ],
}

export const importPreview: ConfigImportResult = {
  changed: true,
  dryRun: true,
  backup: null,
  providersCount: 2,
  missingKeys: ["treg"],
  diff: { providersAdded: ["treg"], providersRemoved: [], providersChanged: ["mock"], routingChanged: true, budgetChanged: false },
}
