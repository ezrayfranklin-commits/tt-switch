/**
 * Provider and config helpers behind the `--json` commands the desktop app uses (design 0001 §6.2).
 * Nothing here prints; main.ts formats the output. Key values are never returned, only `keyHint`.
 */
import { createAdapter, PRESETS } from "../adapters/index.js";
import { describeSecretRef, getSecretBundle, getSecretBundleHints, getSecretHint, resolveSecret, secretSource, validateProviderId } from "../core/config.js";
import { toolDisabledReason } from "../core/policy.js";
import { redactString } from "../core/redact.js";
import type { Storage } from "../core/storage.js";
import { type AppConfig, type ProviderConfig, type SecretRef, TOOL_POLICY_MODES, type ToolInfo, type ToolPolicy, type ToolPolicyMode } from "../core/types.js";

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

export function validateEnvName(name: string): void {
  if (!ENV_NAME_RE.test(name)) throw new Error(`Invalid environment variable name "${name}". Use letters, digits and _, not starting with a digit.`);
}

/** `--website`: an http(s) URL, or "" to clear. Returns undefined for "". */
export function parseWebsite(raw: string): string | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`--website must be an http(s) URL (got "${s}")`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`--website must be an http(s) URL (got "${s}")`);
  return s;
}

/** `--notes`: trimmed, at most 200 characters, or "" to clear. Returns undefined for "". */
export function parseNotes(raw: string): string | undefined {
  const s = raw.trim();
  if (s.length > 200) throw new Error("--notes must be at most 200 characters");
  return s || undefined;
}

export type SecretGroups<V> = { env: Record<string, V>; headers: Record<string, V> };

/** Saved env vars / headers with `--secrets-merge` changes applied: a string sets a name, null removes it. */
export function mergeSecrets(saved: { env?: Record<string, string>; headers?: Record<string, string> }, change: SecretGroups<string | null>): SecretGroups<string> {
  const apply = (base: Record<string, string> | undefined, edits: Record<string, string | null>) => {
    const out = { ...(base ?? {}) };
    for (const [k, v] of Object.entries(edits)) {
      if (v === null) delete out[k];
      else out[k] = v;
    }
    return out;
  };
  return { env: apply(saved.env, change.env), headers: apply(saved.headers, change.headers) };
}

/** Store key under which `--key-stdin` saves a provider's main key. */
export const keySecretName = (id: string) => `provider:${id}:key`;

/** One row of `provider status --json`; also returned by `provider add/set --json` as `{ provider }`. */
export function providerStatus(p: ProviderConfig, storage?: Storage) {
  const preset = PRESETS.find((x) => x.kind === p.kind);
  let methods: string[] = [];
  let hasKey: boolean | null = null;
  let error: string | undefined;
  try {
    const a = createAdapter(p);
    methods = a.capabilities().methods;
    hasKey = a.hasCredentials ? a.hasCredentials() : null;
  } catch (e) {
    error = redactString((e as Error).message);
  }
  let indexedToolCount = 0;
  try {
    indexedToolCount = storage?.countTools(p.id) ?? 0;
  } catch {
    // An unreadable tool index must not break the provider list.
  }
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    description: preset?.description ?? "",
    enabled: p.enabled,
    billing: p.billing ?? "default",
    paidAllowed: p.authorization.allowPaid,
    maxCostPerCallUsd: p.authorization.maxCostPerCallUsd ?? null,
    needsKey: Boolean(preset?.keyEnv),
    hasKey,
    keyRef: describeSecretRef(p.auth),
    keySource: secretSource(p.auth),
    keyEnvName: p.auth?.type === "env" ? p.auth.name : null,
    keyHint: getSecretHint(p.auth),
    /** MCP env vars / headers: names with masked hints ("••••7f2a"), never values. Null when none are saved. */
    upstreamHints: getSecretBundleHints(p.upstreamSecretsKey),
    signupUrl: preset?.signupUrl ?? null,
    docsUrl: preset?.docsUrl ?? null,
    endpoint: p.transport ? (p.transport.type === "stdio" ? `stdio ${p.transport.command}` : p.transport.url) : (p.endpoint ?? null),
    toolPolicy: p.toolPolicy ?? { mode: "all" as ToolPolicyMode, tools: [] as string[] },
    indexedToolCount,
    canTest: methods.includes("testConnection"),
    canBalance: methods.includes("getBalance"),
    methods,
    importedFrom: p.importedFrom ?? null,
    notes: p.notes ?? null,
    website: p.website ?? null,
    error,
  };
}

export type ProviderStatus = ReturnType<typeof providerStatus>;

/** A tool as listed by `provider tools --json`. */
export function toolRow(p: ProviderConfig, t: ToolInfo) {
  const off = toolDisabledReason(p, t.name);
  return {
    id: `${p.id}/${t.name}`,
    name: t.name,
    title: t.title ?? null,
    description: t.description,
    billing: p.billing ?? t.billing.value ?? "unknown",
    billingSource: p.billing ? "manual" : t.billing.source,
    priceUsd: t.price.value?.usd ?? null,
    priceSource: t.price.source,
    enabled: !off,
    unavailable: t.unavailable ?? null,
  };
}

export interface ToolRuleEdit {
  clear?: boolean;
  mode?: string;
  disable?: string[];
  enable?: string[];
}

/**
 * Apply `provider set` tool switches. Order: clear, mode, then each disable/enable.
 * Changing the mode starts an empty list (the same names mean the opposite in the other mode).
 * Disabling under "all" switches to a denylist; enabling under "all" changes nothing.
 * A denylist with no names is the same as "all" and is dropped.
 */
export function applyToolRules(current: ToolPolicy | undefined, e: ToolRuleEdit): ToolPolicy | undefined {
  let pol: ToolPolicy = e.clear || !current ? { mode: "all", tools: [] } : { mode: current.mode, tools: [...current.tools] };
  if (e.mode !== undefined) {
    if (!(TOOL_POLICY_MODES as readonly string[]).includes(e.mode)) throw new Error(`--tool-mode must be one of: ${TOOL_POLICY_MODES.join(", ")}`);
    if (e.mode !== pol.mode) pol = { mode: e.mode as ToolPolicyMode, tools: [] };
  }
  const check = (n: string) => {
    if (!n.trim()) throw new Error("Tool names must not be empty");
  };
  for (const n of e.disable ?? []) {
    check(n);
    if (pol.mode === "all") pol = { mode: "denylist", tools: [n] };
    else if (pol.mode === "denylist") pol.tools = [...new Set([...pol.tools, n])];
    else pol.tools = pol.tools.filter((x) => x !== n);
  }
  for (const n of e.enable ?? []) {
    check(n);
    if (pol.mode === "denylist") pol.tools = pol.tools.filter((x) => x !== n);
    else if (pol.mode === "allowlist") pol.tools = [...new Set([...pol.tools, n])];
  }
  if (pol.mode === "all" || (pol.mode === "denylist" && !pol.tools.length)) return undefined;
  pol.tools.sort();
  return pol;
}

/** Register every stored secret of every provider so redactString masks them anywhere in the output. */
export function registerProviderSecrets(cfg: AppConfig): void {
  for (const p of cfg.providers) {
    resolveSecret(p.auth);
    getSecretBundle(p.upstreamSecretsKey);
  }
}

/** Deep copy with every string passed through redactString. Keys are kept as they are (unlike redact()). */
export function redactStrings<T>(v: T): T {
  if (typeof v === "string") return redactString(v) as T;
  if (Array.isArray(v)) return v.map((x) => redactStrings(x)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactStrings(x)])) as T;
  return v;
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Check a config file from `config import` before anything is written. Throws with every problem found. */
export function validateImportedConfig(raw: unknown): AppConfig {
  const errs: string[] = [];
  if (!isObj(raw)) throw new Error("Config must be a JSON object");
  if (raw.version !== 1) errs.push(`version must be 1 (got ${JSON.stringify(raw.version)})`);
  if (!Array.isArray(raw.providers)) errs.push("providers must be an array");
  const seen = new Set<string>();
  for (const [i, p] of (Array.isArray(raw.providers) ? raw.providers : []).entries()) {
    const at = `providers[${i}]`;
    if (!isObj(p)) {
      errs.push(`${at} must be an object`);
      continue;
    }
    try {
      validateProviderId(String(p.id));
    } catch (e) {
      errs.push(`${at}: ${(e as Error).message}`);
    }
    if (seen.has(String(p.id))) errs.push(`${at}: duplicate id "${String(p.id)}"`);
    seen.add(String(p.id));
    if (typeof p.kind !== "string" || !p.kind) errs.push(`${at}: kind must be a string`);
    if (typeof p.name !== "string") errs.push(`${at}: name must be a string`);
    if (typeof p.enabled !== "boolean") errs.push(`${at}: enabled must be true or false`);
    if (!isObj(p.authorization) || typeof p.authorization.allowPaid !== "boolean") errs.push(`${at}: authorization.allowPaid must be true or false`);
    const auth = p.auth as SecretRef | undefined;
    if (auth !== undefined && (!isObj(auth) || !["none", "env", "store"].includes(String(auth.type)))) errs.push(`${at}: auth must be a secret reference ({type: none|env|store})`);
    const tp = p.toolPolicy as ToolPolicy | undefined;
    if (tp !== undefined && (!isObj(tp) || !(TOOL_POLICY_MODES as readonly string[]).includes(String(tp.mode)) || !Array.isArray(tp.tools) || tp.tools.some((t) => typeof t !== "string")))
      errs.push(`${at}: toolPolicy must be {mode: all|allowlist|denylist, tools: string[]}`);
    if (JSON.stringify(p).includes("***")) errs.push(`${at}: contains a redacted value ("***"); fix it before importing`);
  }
  if (raw.routing !== undefined && !isObj(raw.routing)) errs.push("routing must be an object");
  if (raw.budget !== undefined && !isObj(raw.budget)) errs.push("budget must be an object");
  if (errs.length) throw new Error(`Invalid config:\n  - ${errs.join("\n  - ")}`);
  return raw as unknown as AppConfig;
}

export interface ConfigDiff {
  providersAdded: string[];
  providersRemoved: string[];
  providersChanged: string[];
  routingChanged: boolean;
  budgetChanged: boolean;
}

/** What `config import` would change, by provider id plus the routing and budget sections (for the app's preview). */
export function configDiff(before: AppConfig | null, next: AppConfig): ConfigDiff {
  const old = new Map((before?.providers ?? []).map((p) => [p.id, JSON.stringify(p)]));
  const now = new Map(next.providers.map((p) => [p.id, JSON.stringify(p)]));
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
  return {
    providersAdded: [...now.keys()].filter((id) => !old.has(id)),
    providersRemoved: [...old.keys()].filter((id) => !now.has(id)),
    providersChanged: [...now.keys()].filter((id) => old.has(id) && old.get(id) !== now.get(id)),
    routingChanged: !same(before?.routing, next.routing),
    budgetChanged: !same(before?.budget, next.budget),
  };
}
