import type { BudgetView, ClientStatus, ProviderStatus, RouteResult, StrategySettings } from "@/lib/api"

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
    signupUrl: "https://treg.to",
    endpoint: "https://treg.to",
    canTest: true,
    canBalance: true,
    methods: ["searchTools", "testConnection", "getBalance"],
    importedFrom: null,
  },
]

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
