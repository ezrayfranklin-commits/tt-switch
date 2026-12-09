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
  /** Set by a reader when the entry uses a feature Agent Switch cannot reproduce; import skips it with this reason. */
  unsupported?: string;
  [k: string]: unknown;
}

export interface FoundServer {
  name: string;
  /** "user", "local", "project". */
  scope: string;
  entry: McpServerEntry;
}

/** What `install` writes: how to start `agent-switch serve`. */
export interface ServeEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface WriteResult {
  file: string;
  changed: boolean;
  backup: string | null;
}

export interface WriteOptions {
  file?: string;
  backupDir: string;
  dryRun?: boolean;
}

export const SERVER_KEY = "agent-switch";

/** True if an entry launches Agent Switch itself (never import it, that would loop). */
export function isAgentSwitchEntry(name: string, e: McpServerEntry): boolean {
  if (name === SERVER_KEY) return true;
  const cmd = [e.command ?? "", ...(e.args ?? [])].join(" ");
  return /agent-switch/.test(cmd) && /\bserve\b/.test(cmd);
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
