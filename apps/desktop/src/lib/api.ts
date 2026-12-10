import { invoke, isTauri } from "@tauri-apps/api/core"

/**
 * Data access for the desktop app. Every call runs the Every Free API CLI with `--json`
 * through the Rust `every_free_api` command (src-tauri/src/bridge.rs). No core logic lives here.
 * Shapes mirror the CLI output; see tests/integration/cli-json.test.ts in the repo root.
 */

export type Billing = "free" | "paid" | "unknown"
export type Strategy = "free-only" | "free-first" | "lowest-cost" | "manual"
export type BudgetWindow = "day" | "month" | "all"

export interface ProviderStatus {
  id: string
  name: string
  kind: string
  enabled: boolean
  billing: string
  paidAllowed: boolean
  maxCostPerCallUsd: number | null
  needsKey: boolean
  hasKey: boolean | null
  keyRef: string
  signupUrl: string | null
  endpoint: string | null
  canTest: boolean
  canBalance: boolean
  methods: string[]
  importedFrom: string | null
  error?: string
}

export interface TestResult {
  id: string
  supported: boolean
  ok: boolean
  message: string
}

export interface BalanceResult {
  id: string
  supported: boolean
  usd?: number | null
  source?: string
  note?: string | null
  checkedAt?: string | null
}

export type ClientId = "claude" | "codex" | "pi"

export interface ClientStatus {
  id: ClientId
  label: string
  supported: boolean
  checkCommand: string
  file: string
  /** False when the client's config folder is missing (e.g. Pi not installed); install will fail. */
  configDirExists: boolean
  /** null when the config file could not be read; see `error`. */
  installed: boolean | null
  entry: { type: string | null; command: string | null; args: string[] } | null
  /** Entries under the old name ("agent-switch", before the rename to Every Free API). install replaces them, uninstall removes them. */
  legacy?: string[]
  /** Number of backups install/uninstall/restore made of this client's config file. */
  backups: number
  error: string | null
}

export interface ClientWriteResult {
  client: ClientId
  action: "install" | "uninstall"
  dryRun: boolean
  file: string
  changed: boolean
  backup: string | null
  /** Old "agent-switch" entries this write removed. */
  removedLegacy?: string[]
}

export interface BackupList {
  client: ClientId
  file: string
  /** Absolute paths, newest first. */
  backups: string[]
}

export interface RestoreResult {
  client: ClientId
  action: "restore"
  file: string
  from: string
  /** Backup of the file as it was just before the restore, so the restore can be undone. */
  previous: string | null
}

export interface SearchHit {
  id: string
  provider: string
  name: string
  title?: string
  description?: string
  billing: Billing
  billingSource?: string
  priceUsd: number | null
  priceSource?: string
  priceModel?: string
}

export interface SearchResult {
  query: string
  hits: SearchHit[]
  errors: Record<string, string>
}

export interface CapabilityInfo {
  id: string
  title: string
  description: string
  keywords: string[]
  sideEffect: boolean
  routable: boolean
  unroutableReason: string | null
  implementations: Array<{ id: string; upstream: string; platforms: string[] }>
}

export interface Candidate {
  implementation: string
  provider: string
  providerKind: string
  tool: string
  toolId: string
  billing: Billing
  priceUsd: number | null
  priceSource: string
  priceModel?: string
  hasKey: boolean
  status: string
  reason: string
  rank?: number
}

export interface BudgetView {
  maxPerCallUsd: number | null
  maxTotalUsd: number | null
  window: BudgetWindow
  spentUsd: number
  remainingUsd: number | null
}

export interface RouteResult {
  capability: string
  title: string
  routable: boolean
  unroutableReason?: string
  strategy: Strategy
  candidates: Candidate[]
  order: string[]
  budget: BudgetView
  chosen: string | null
  explanation: string
  statusLabels: Record<string, string>
}

export interface StrategySettings {
  strategy: Strategy
  isDefault: boolean
  providerOrder: string[]
  maxAttempts: number
  strategies: Strategy[]
}

export interface CallLog {
  id: number
  ts: string
  provider: string
  tool: string
  status: string
  reason: string | null
  cost_usd: number | null
  cost_source: string | null
  duration_ms: number | null
  request_id: string | null
  attempt: number | null
}

export interface BridgeInfo {
  /** "standalone": the CLI bundled in the app (Node built in); "node": the repo checkout (dev). */
  mode: "standalone" | "node"
  node: string | null
  cli: string
  cli_exists: boolean
  /** Copy that `install` points MCP clients at (<data dir>/bin/every-free-api). */
  stable_binary: string | null
  data_dir: string | null
  claude_config_dir: string | null
  codex_home: string | null
  pi_dir: string | null
}

export class NotInDesktopError extends Error {
  constructor() {
    super("请在 Every Free API 桌面应用中打开（npm run tauri dev）")
  }
}

/** Run `every-free-api <args> --json` and parse the result. */
export async function cli<T>(args: string[]): Promise<T> {
  if (!isTauri()) throw new NotInDesktopError()
  const raw = await invoke<string>("every_free_api", { args })
  return JSON.parse(raw) as T
}

export const api = {
  providers: () => cli<ProviderStatus[]>(["provider", "status"]),
  testProvider: (id: string) => cli<TestResult>(["provider", "test", id]),
  balance: (id: string) => cli<BalanceResult>(["provider", "balance", id]),
  clients: () => cli<ClientStatus[]>(["clients"]),
  install: (client: ClientId, dryRun = false) =>
    cli<ClientWriteResult & { entry?: unknown }>(["install", client, ...(dryRun ? ["--dry-run"] : [])]),
  uninstall: (client: ClientId) => cli<ClientWriteResult>(["uninstall", client]),
  backups: (client: ClientId) => cli<BackupList>(["restore", client, "--list"]),
  restore: (client: ClientId, from?: string) => cli<RestoreResult>(["restore", client, ...(from ? ["--from", from] : [])]),
  search: (query: string) => cli<SearchResult>(["search", ...query.split(/\s+/).filter(Boolean)]),
  capabilities: () => cli<CapabilityInfo[]>(["capabilities"]),
  route: (capability: string, strategy?: Strategy) =>
    cli<RouteResult>(["route", capability, ...(strategy ? ["--strategy", strategy] : [])]),
  strategy: () => cli<StrategySettings>(["strategy"]),
  setStrategy: (s: { strategy?: Strategy; maxAttempts?: number }) =>
    cli<StrategySettings>([
      "strategy",
      ...(s.strategy ? [s.strategy] : []),
      ...(s.maxAttempts ? ["--max-attempts", String(s.maxAttempts)] : []),
    ]),
  budget: () => cli<BudgetView>(["budget"]),
  setBudget: (b: { maxTotalUsd: number | null; maxPerCallUsd: number | null; window: BudgetWindow }) =>
    cli<Partial<BudgetView>>([
      "budget",
      "set",
      "--window",
      b.window,
      ...(b.maxTotalUsd == null ? ["--no-max-total"] : ["--max-total-usd", String(b.maxTotalUsd)]),
      ...(b.maxPerCallUsd == null ? ["--no-max-per-call"] : ["--max-per-call-usd", String(b.maxPerCallUsd)]),
    ]),
  logs: (limit = 200) => cli<CallLog[]>(["logs", "--limit", String(limit)]),
  bridgeInfo: async (): Promise<BridgeInfo | null> => (isTauri() ? invoke<BridgeInfo>("bridge_info") : null),
}

export function usd(v: number | null | undefined, digits = 4): string {
  if (v == null) return "未知"
  if (v === 0) return "免费"
  return `$${v.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "")}`
}
