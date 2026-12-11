import { invoke, isTauri } from "@tauri-apps/api/core"

import i18n from "@/i18n"
import { formatUsd } from "./format"

/**
 * Data access for the desktop app. Every call runs the TT Switch CLI with `--json`
 * through the Rust `tt_switch` command (src-tauri/src/bridge.rs). No core logic lives here.
 * Shapes mirror the CLI output; see tests/integration/cli-json.test.ts in the repo root.
 */

export type Billing = "free" | "paid" | "unknown"
export type Strategy = "free-only" | "free-first" | "lowest-cost" | "manual"
export type BudgetWindow = "day" | "month" | "all"

export type ToolPolicyMode = "all" | "allowlist" | "denylist"

export interface ProviderStatus {
  id: string
  name: string
  kind: string
  description?: string
  enabled: boolean
  billing: string
  paidAllowed: boolean
  maxCostPerCallUsd: number | null
  needsKey: boolean
  hasKey: boolean | null
  keyRef: string
  /** Where the key comes from. Key values never reach the app, only `keyHint` (e.g. "••••7f2a"). */
  keySource?: "none" | "store" | "env"
  keyEnvName?: string | null
  keyHint?: string | null
  /** MCP env vars / headers saved on this machine: names and masked tails ("••••7f2a"), never values. Null when none. */
  upstreamHints?: { env: SecretHint[]; headers: SecretHint[] } | null
  signupUrl: string | null
  docsUrl?: string | null
  endpoint: string | null
  toolPolicy?: { mode: ToolPolicyMode; tools: string[] }
  indexedToolCount?: number
  canTest: boolean
  canBalance: boolean
  methods: string[]
  importedFrom: string | null
  /** Free-text note and website link set in the app (`--notes`, `--website`); null when unset. */
  notes?: string | null
  website?: string | null
  error?: string
}

export interface SecretHint {
  name: string
  hint: string
}

export interface ProviderPreset {
  kind: string
  defaultId: string
  name: string
  description: string
  endpoint?: string
  authMethod: string
  /** Set when the preset takes an API key (its default environment variable). */
  keyEnv?: string
  signupUrl?: string
  docsUrl?: string
}

/** ok: works (key verified when keyChecked). warning_no_key: reachable, but no key yet. */
export type TestStatus = "ok" | "warning_no_key" | "auth_failed" | "network_error"

export interface TestResult {
  id: string
  supported: boolean
  ok: boolean
  status: TestStatus
  keyChecked: boolean
  balanceUsd?: number | null
  message: string
}

/** Form values for adding or changing a provider. `key` goes over stdin only, never into the arguments. */
export interface ProviderInput {
  preset: string
  id?: string
  name?: string
  /** "" clears the saved note / website (edit). Undefined leaves them as they are. */
  notes?: string
  website?: string
  endpoint?: string
  /** "keep" leaves the saved key as it is (edit only). */
  keyMode: "keep" | "store" | "env" | "clear" | "none"
  key?: string
  keyEnv?: string
  allowPaid: boolean
  maxCostUsd?: number
  billing?: Billing | "default"
  /** mcp only. */
  transport?: { type: "stdio"; command: string; args: string[] } | { type: "http" | "sse"; url: string }
  /** mcp only: env vars (stdio) and headers (HTTP); sent over stdin. Undefined keeps the saved ones (edit). */
  secrets?: { env: Record<string, string | null>; headers: Record<string, string | null> }
  /** Edit: change only the names in `secrets` (null removes one) and keep the other saved ones. */
  secretsMerge?: boolean
}

export interface ImportReport {
  client: ClientId
  dryRun: boolean
  file: string
  markedFree: boolean
  imported: Array<{ id: string; name: string; from: string; transport: string }>
  skipped: Array<{ name: string; reason: string }>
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
  /** Entries under an old name ("every-free-api" or "agent-switch", from before the renames). install replaces them, uninstall removes them. */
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
  /** Old "every-free-api" / "agent-switch" entries this write removed. */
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
  /** False when the user switched the tool off (only listed with includeDisabled). */
  enabled?: boolean
}

export interface SearchResult {
  query: string
  hits: SearchHit[]
  errors: Record<string, string>
}

/** One row of `provider tools <id>` (the local tool index of a provider). */
export interface ProviderTool {
  id: string
  name: string
  title: string | null
  description?: string
  billing: Billing
  billingSource?: string
  priceUsd: number | null
  priceSource?: string
  enabled: boolean
  unavailable?: string | null
}

export interface ProviderTools {
  provider: string
  /** "remote-search-only": the provider searches a remote catalog; only tools seen in earlier searches are listed. */
  source: "local-index" | "remote-search-only"
  total: number
  toolPolicy: { mode: ToolPolicyMode; tools: string[] }
  tools: ProviderTool[]
  error: string | null
}

/** `describe <toolId>`: schema, billing, price and on/off state of one tool. */
export interface ToolDetail {
  id: string
  provider: string
  name: string
  title: string | null
  description?: string
  billing: Billing
  billingSource?: string
  priceUsd: number | null
  priceSource: string
  priceModel: string | null
  inputSchema?: JsonSchema
  enabled: boolean
  unavailable: string | null
}

export interface JsonSchema {
  type?: string | string[]
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  enum?: unknown[]
  default?: unknown
  [k: string]: unknown
}

/** `call <id> --free-only`: the trial run. `blocked` with `code` when it was refused before reaching the provider. */
export interface TrialResult {
  ok: boolean
  blocked: boolean
  code: string | null
  requestId: string
  content: Array<{ type: string; text?: string; [k: string]: unknown }>
  error: string | null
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
  /** Why a blocked call was refused (policy or candidate status code, e.g. needs_key, over_cap). Older rows have none. */
  code?: string | null
}

/** `logs summary --window <w>`: totals since the start of the window (UTC, like the budget). */
export interface LogsSummary {
  window: BudgetWindow
  totalCalls: number
  okCalls: number
  errorCalls: number
  blockedCalls: number
  freeCalls: number
  paidCalls: number
  totalCostUsd: number
  byProvider: Array<{ provider: string; calls: number; costUsd: number }>
  byDay: Array<{ day: string; ok: number; error: number; blocked: number; costUsd: number }>
}

export interface ConfigImportResult {
  changed: boolean
  dryRun: boolean
  /** Backup of the previous config.json in <data dir>/backups (the newest 10 are kept); null on a dry run or no change. */
  backup: string | null
  providersCount: number
  /** Providers whose key is stored on another machine; fill them in again here. */
  missingKeys: string[]
  diff: {
    providersAdded: string[]
    providersRemoved: string[]
    providersChanged: string[]
    routingChanged: boolean
    budgetChanged: boolean
  }
}

export interface BridgeInfo {
  /** "standalone": the CLI bundled in the app (Node built in); "node": the repo checkout (dev). */
  mode: "standalone" | "node"
  node: string | null
  cli: string
  cli_exists: boolean
  /** Copy that `install` points MCP clients at (<data dir>/bin/tt-switch). */
  stable_binary: string | null
  data_dir: string | null
  claude_config_dir: string | null
  codex_home: string | null
  pi_dir: string | null
}

export class NotInDesktopError extends Error {
  constructor() {
    super(i18n.t("common.notInDesktop"))
  }
}

/** Run `tt-switch <args> --json` and parse the result. */
export async function cli<T>(args: string[]): Promise<T> {
  if (!isTauri()) throw new NotInDesktopError()
  const raw = await invoke<string>("tt_switch", { args })
  return JSON.parse(raw) as T
}

/** Same, with `stdin` written to the CLI's standard input (keys and other secrets; never in `args`). */
export async function cliStdin<T>(args: string[], stdin: string): Promise<T> {
  if (!isTauri()) throw new NotInDesktopError()
  const raw = await invoke<string>("tt_switch_stdin", { args, stdin })
  return JSON.parse(raw) as T
}

/**
 * CLI arguments for `provider add` / `provider set`, plus what goes over stdin.
 * At most one of the key and the MCP secrets is sent (both use stdin), and neither ever lands in `args`.
 */
export function providerArgs(input: ProviderInput, mode: "add" | "set", id?: string): { args: string[]; stdin: string | null } {
  const args = mode === "add" ? ["provider", "add", input.preset] : ["provider", "set", id ?? input.id ?? ""]
  if (mode === "add" && input.id) args.push("--id", input.id)
  if (input.name) args.push("--name", input.name)
  // `=` form: a value that starts with "-" stays a value.
  if (input.notes !== undefined) args.push(`--notes=${input.notes}`)
  if (input.website !== undefined) args.push(`--website=${input.website}`)
  if (input.endpoint) args.push("--endpoint", input.endpoint)
  let stdin: string | null = null
  if (input.keyMode === "store" && input.key) {
    args.push("--key-stdin")
    stdin = input.key
  } else if (input.keyMode === "env" && input.keyEnv) args.push("--key-env", input.keyEnv)
  else if (input.keyMode === "clear" && mode === "set") args.push("--clear-key")
  if (input.allowPaid) args.push("--allow-paid", "--max-cost-usd", String(input.maxCostUsd ?? 0))
  else if (mode === "set") args.push("--no-allow-paid")
  if (input.billing && (mode === "set" || input.billing !== "default")) args.push("--billing", input.billing)
  if (mode === "add" && input.transport) {
    if (input.transport.type === "stdio") {
      args.push("--command", input.transport.command)
      for (const a of input.transport.args) args.push(`--arg=${a}`)
    } else args.push("--url", input.transport.url, "--transport", input.transport.type)
  }
  const s = input.secrets
  if (s && stdin === null && (mode === "set" || Object.keys(s.env).length || Object.keys(s.headers).length)) {
    args.push("--secrets-stdin")
    if (mode === "set" && input.secretsMerge) args.push("--secrets-merge")
    stdin = JSON.stringify(s)
  }
  return { args, stdin }
}

async function writeProvider(input: ProviderInput, mode: "add" | "set", id?: string) {
  const { args, stdin } = providerArgs(input, mode, id)
  const r = stdin === null ? await cli<{ provider: ProviderStatus }>(args) : await cliStdin<{ provider: ProviderStatus }>(args, stdin)
  return r.provider
}

export const api = {
  providers: () => cli<ProviderStatus[]>(["provider", "status"]),
  presets: () => cli<ProviderPreset[]>(["provider", "presets"]),
  addProvider: (input: ProviderInput) => writeProvider(input, "add"),
  updateProvider: (id: string, input: ProviderInput) => writeProvider(input, "set", id),
  setEnabled: (id: string, enabled: boolean) =>
    cli<{ provider: ProviderStatus }>(["provider", "set", id, enabled ? "--enable" : "--disable"]).then((r) => r.provider),
  removeProvider: (id: string) => cli<{ id: string; removed: boolean; secretsDeleted: boolean }>(["provider", "remove", id]),
  importPreview: (client: ClientId) => cli<ImportReport>(["import", client, "--dry-run"]),
  importServers: (client: ClientId, names: string[], markFree: boolean) =>
    cli<ImportReport>(["import", client, ...names.map((n) => `--only=${n}`), ...(markFree ? ["--mark-free"] : [])]),
  openDataDir: () => (isTauri() ? invoke<string>("open_data_dir") : Promise.reject(new NotInDesktopError())),
  testProvider: (id: string) => cli<TestResult>(["provider", "test", id]),
  balance: (id: string) => cli<BalanceResult>(["provider", "balance", id]),
  clients: () => cli<ClientStatus[]>(["clients"]),
  install: (client: ClientId, dryRun = false) =>
    cli<ClientWriteResult & { entry?: unknown }>(["install", client, ...(dryRun ? ["--dry-run"] : [])]),
  uninstall: (client: ClientId) => cli<ClientWriteResult>(["uninstall", client]),
  backups: (client: ClientId) => cli<BackupList>(["restore", client, "--list"]),
  restore: (client: ClientId, from?: string) => cli<RestoreResult>(["restore", client, ...(from ? ["--from", from] : [])]),
  search: (query: string, o: { provider?: string; includeDisabled?: boolean; limit?: number } = {}) =>
    cli<SearchResult>([
      "search",
      ...query.split(/\s+/).filter(Boolean),
      ...(o.provider ? ["--provider", o.provider] : []),
      ...(o.includeDisabled ? ["--include-disabled"] : []),
      ...(o.limit ? ["--limit", String(o.limit)] : []),
    ]),
  providerTools: (id: string) => cli<ProviderTools>(["provider", "tools", id]),
  /** Per-tool switch (the provider's tool policy). The `=` form keeps a tool name that starts with "-" an argument. */
  setToolEnabled: (provider: string, tool: string, enabled: boolean) =>
    cli<{ provider: ProviderStatus }>(["provider", "set", provider, `${enabled ? "--enable-tool" : "--disable-tool"}=${tool}`]).then((r) => r.provider),
  /** Turn every tool of a provider back on (tool policy back to "all"). */
  clearToolRules: (provider: string) =>
    cli<{ provider: ProviderStatus }>(["provider", "set", provider, "--clear-tool-rules"]).then((r) => r.provider),
  describe: (toolId: string) => cli<ToolDetail>(["describe", toolId]),
  /** Trial run. The CLI refuses anything that is not a free tool (`--free-only`), so it never costs money. */
  tryTool: (toolId: string, args: Record<string, unknown>) =>
    cli<TrialResult>(["call", toolId, "--free-only", "--args", JSON.stringify(args)]),
  /** Save only the key (over stdin), leaving every other setting as it is. */
  setKey: (provider: string, key: string) =>
    cliStdin<{ provider: ProviderStatus }>(["provider", "set", provider, "--key-stdin"], key).then((r) => r.provider),
  /** Allow paid calls for a provider with this per-call ceiling (USD). */
  allowPaid: (provider: string, maxCostUsd: number) =>
    cli<{ provider: ProviderStatus }>(["provider", "set", provider, "--allow-paid", "--max-cost-usd", String(maxCostUsd)]).then((r) => r.provider),
  /** Mark a provider's billing by hand (`free` lets a custom provider run; the CLI also accepts `default`). */
  setBilling: (provider: string, billing: Billing | "default") =>
    cli<{ provider: ProviderStatus }>(["provider", "set", provider, "--billing", billing]).then((r) => r.provider),
  capabilities: () => cli<CapabilityInfo[]>(["capabilities"]),
  route: (capability: string, strategy?: Strategy) =>
    cli<RouteResult>(["route", capability, ...(strategy ? ["--strategy", strategy] : [])]),
  strategy: () => cli<StrategySettings>(["strategy"]),
  /** `providerOrder: []` clears the order (back to the order the providers were added in). */
  setStrategy: (s: { strategy?: Strategy; maxAttempts?: number; providerOrder?: string[] }) =>
    cli<StrategySettings>([
      "strategy",
      ...(s.strategy ? [s.strategy] : []),
      ...(s.maxAttempts ? ["--max-attempts", String(s.maxAttempts)] : []),
      ...(s.providerOrder ? [`--order=${s.providerOrder.join(",")}`] : []),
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
  /** Remove every global limit (total and per call). Providers keep their own per-call caps. */
  clearBudget: () => cli<Partial<BudgetView>>(["budget", "set", "--clear"]),
  logs: (limit = 200) => cli<CallLog[]>(["logs", "--limit", String(limit)]),
  logsSummary: (window: BudgetWindow) => cli<LogsSummary>(["logs", "summary", "--window", window]),
  /** Save config.json without keys (`config export`) as ~/Downloads/<name>. Returns the file path. */
  saveConfigExport: (name: string) =>
    isTauri() ? invoke<string>("save_config_export", { name }) : Promise.reject(new NotInDesktopError()),
  /** Replace config.json with `text` (over stdin). The CLI backs up the current config to backups/ first. */
  configImport: (text: string, dryRun: boolean) =>
    cliStdin<ConfigImportResult>(["config", "import", "--stdin", ...(dryRun ? ["--dry-run"] : [])], text),
  bridgeInfo: async (): Promise<BridgeInfo | null> => (isTauri() ? invoke<BridgeInfo>("bridge_info") : null),
}

export function usd(v: number | null | undefined, digits = 4): string {
  if (v == null) return i18n.t("common.unknown")
  if (v === 0) return i18n.t("billing.free")
  return formatUsd(v, digits)
}
