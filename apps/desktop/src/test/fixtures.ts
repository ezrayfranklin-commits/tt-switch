import type { BudgetView, ClientStatus, ImportReport, ProviderPreset, ProviderStatus, RouteResult, StrategySettings } from "@/lib/api"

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
    billing: "unknown",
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
  skipped: [{ name: "every-free-api", reason: "this is Every Free API itself (or its old name, Agent Switch)" }],
}

export const codexBackups = ["/tmp/as/backups/codex-config.toml.2026-12-09T10-00-02Z.bak", "/tmp/as/backups/codex-config.toml.2026-12-09T09-00-01Z.bak"]

export const clients: ClientStatus[] = [
  { id: "claude", label: "Claude Code", supported: true, checkCommand: "claude mcp list", file: "/tmp/claude/.claude.json", configDirExists: true, installed: false, entry: null, legacy: ["agent-switch"], backups: 0, error: null },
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
