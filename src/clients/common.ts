/** Shared shapes for MCP client config files (Claude Code, Codex, Pi). */

/** A server entry normalized to Claude Code's field names. Readers convert their native format to this. */
export interface McpServerEntry {
  type?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  /** false when the client keeps the entry but does not connect it. */
  enabled?: boolean;
  /** Set by a reader when the entry uses a feature TT Switch cannot reproduce; import skips it with this reason. */
  unsupported?: string;
  [k: string]: unknown;
}

export interface FoundServer {
  name: string;
  /** "user", "local", "project". */
  scope: string;
  entry: McpServerEntry;
}

/** What `install` writes: how to start `tt-switch serve`. */
export interface ServeEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface WriteResult {
  file: string;
  changed: boolean;
  backup: string | null;
  /** Old entries (from when the project was called Every Free API or Agent Switch) that this write removed. */
  removedLegacy?: string[];
}

export interface WriteOptions {
  file?: string;
  backupDir: string;
  dryRun?: boolean;
}

export const SERVER_KEY = "tt-switch";
/**
 * Server keys written by earlier versions, newest first (Every Free API, before that Agent Switch; see ADR 0005
 * and 0006). install replaces them, uninstall removes them.
 */
export const LEGACY_SERVER_KEYS = ["every-free-api", "agent-switch"] as const;

/** True if an entry launches this gateway itself, under the current or the old name (never import it, that would loop). */
export function isOwnEntry(name: string, e: McpServerEntry): boolean {
  if (name === SERVER_KEY || (LEGACY_SERVER_KEYS as readonly string[]).includes(name)) return true;
  const cmd = [e.command ?? "", ...(e.args ?? [])].join(" ");
  return /\b(tt-switch|ttsw|every-free-api|efapi|agent-switch)\b/.test(cmd) && /\bserve\b/.test(cmd);
}

/** Legacy keys present in `servers`. */
export function legacyKeysIn(servers: Record<string, unknown>): string[] {
  return LEGACY_SERVER_KEYS.filter((k) => Object.hasOwn(servers, k));
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/** Deep equality for plain JSON/TOML data. */
export function sameData(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v === "bigint") return `${v}n`;
  if (v instanceof Date) return `${v.constructor.name}:${v.toISOString()}`;
  if (isRecord(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
  return v;
}

export function stringMap(v: unknown): Record<string, string> | undefined {
  if (!isRecord(v)) return undefined;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)]));
}
