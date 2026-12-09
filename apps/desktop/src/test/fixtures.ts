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

export const clients: ClientStatus[] = [
  { id: "claude", label: "Claude Code", supported: true, checkCommand: "claude mcp list", installed: false, file: "/tmp/claude/.claude.json", entry: null, note: null },
  { id: "codex", label: "Codex", supported: false, checkCommand: "codex mcp list", installed: null, file: null, entry: null, note: "not supported on this version yet" },
  { id: "pi", label: "Pi", supported: false, checkCommand: "pi mcp list", installed: null, file: null, entry: null, note: "not supported on this version yet" },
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
