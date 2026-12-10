import fs from "node:fs";
import path from "node:path";
import { APP_ID, atomicWrite, dataDir, LEGACY_DB_NAMES, readJson } from "./fsutil.js";
import { registerSecret } from "./redact.js";
import type { AppConfig, ProviderConfig, SecretRef } from "./types.js";

export const configPath = () => path.join(dataDir(), "config.json");
export const secretsPath = () => path.join(dataDir(), "secrets.json");
/**
 * Log database. A folder set through the environment that only has a database under an earlier name
 * (every-free-api.db, agent-switch.db) keeps using it instead of starting an empty one.
 */
export const dbPath = () => {
  const next = path.join(dataDir(), `${APP_ID}.db`);
  if (fs.existsSync(next)) return next;
  const legacy = LEGACY_DB_NAMES.map((n) => path.join(dataDir(), n)).find((p) => fs.existsSync(p));
  return legacy ?? next;
};
export const backupsDir = () => path.join(dataDir(), "backups");

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export function validateProviderId(id: string): void {
  if (!ID_RE.test(id)) throw new Error(`Invalid provider id "${id}": use lowercase letters, digits, "-" or "_" (max 48).`);
}

export function loadConfig(): AppConfig {
  const cfg = readJson<AppConfig>(configPath(), { version: 1, providers: [] });
  if (cfg.version !== 1 || !Array.isArray(cfg.providers)) throw new Error(`Unsupported config format in ${configPath()}`);
  return cfg;
}

export function saveConfig(cfg: AppConfig): void {
  atomicWrite(configPath(), JSON.stringify(cfg, null, 2) + "\n", 0o600);
}

export function getProvider(cfg: AppConfig, id: string): ProviderConfig {
  const p = cfg.providers.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown provider "${id}". Run: tt-switch provider list`);
  return p;
}

export function upsertProvider(cfg: AppConfig, p: ProviderConfig): void {
  validateProviderId(p.id);
  const i = cfg.providers.findIndex((x) => x.id === p.id);
  if (i >= 0) cfg.providers[i] = p;
  else cfg.providers.push(p);
}

// ---- secrets.json (mode 0600). Values: string, or Record<string,string> for env/header bundles.

type SecretValue = string | Record<string, Record<string, string>>;
type SecretFile = Record<string, SecretValue>;

function loadSecrets(): SecretFile {
  return readJson<SecretFile>(secretsPath(), {});
}

export function setSecret(key: string, value: SecretValue): void {
  const s = loadSecrets();
  s[key] = value;
  atomicWrite(secretsPath(), JSON.stringify(s, null, 2) + "\n", 0o600);
}

export function deleteSecret(key: string): void {
  const s = loadSecrets();
  if (!(key in s)) return;
  delete s[key];
  atomicWrite(secretsPath(), JSON.stringify(s, null, 2) + "\n", 0o600);
}

export function getSecretBundle(key: string | undefined): { env?: Record<string, string>; headers?: Record<string, string> } {
  if (!key) return {};
  const v = loadSecrets()[key];
  if (!v || typeof v === "string") return {};
  for (const group of Object.values(v)) for (const val of Object.values(group)) registerSecret(val);
  return v as { env?: Record<string, string>; headers?: Record<string, string> };
}

/** Resolve a secret reference. Returns undefined if missing. Registers the value for redaction. */
export function resolveSecret(ref: SecretRef | undefined): string | undefined {
  if (!ref || ref.type === "none") return undefined;
  let v: string | undefined;
  if (ref.type === "env") v = process.env[ref.name];
  else {
    const raw = loadSecrets()[ref.key];
    v = typeof raw === "string" ? raw : undefined;
  }
  registerSecret(v);
  return v || undefined;
}

/** Key length under which the hint shows no characters at all. */
const HINT_MIN_LENGTH = 8;

/**
 * Masked hint for a saved key: "••••7f2a" (last 4 characters), or "••••" for keys shorter than 8.
 * Null when no key is set. The full value is registered for redaction and never returned.
 */
export function getSecretHint(ref: SecretRef | undefined): string | null {
  const v = resolveSecret(ref);
  return v ? maskSecret(v) : null;
}

const maskSecret = (v: string) => (v.length < HINT_MIN_LENGTH ? "••••" : `••••${v.slice(-4)}`);

export type BundleHint = { name: string; hint: string };

/**
 * Masked hints for a saved MCP env / header bundle: each name with "••••7f2a", the same rule as getSecretHint
 * (a leading "Bearer " is skipped, so the tail is the key's). Lists, not maps: JSON output masks whole values
 * under names such as "Authorization". Null when nothing is saved. Values are never returned.
 */
export function getSecretBundleHints(key: string | undefined): { env: BundleHint[]; headers: BundleHint[] } | null {
  const b = getSecretBundle(key);
  const hints = (g: Record<string, string> | undefined) =>
    Object.entries(g ?? {}).map(([name, v]) => ({ name, hint: maskSecret(String(v).replace(/^Bearer\s+/i, "")) }));
  const env = hints(b.env);
  const headers = hints(b.headers);
  return env.length || headers.length ? { env, headers } : null;
}

/** Where the key comes from, for forms: "none" | "store" | "env". */
export function secretSource(ref: SecretRef | undefined): "none" | "store" | "env" {
  return !ref || ref.type === "none" ? "none" : ref.type;
}

export function describeSecretRef(ref: SecretRef | undefined): string {
  if (!ref || ref.type === "none") return "none";
  if (ref.type === "env") return `env:${ref.name}${process.env[ref.name] ? "" : " (not set)"}`;
  return `stored${resolveSecret(ref) ? "" : " (missing)"}`;
}
