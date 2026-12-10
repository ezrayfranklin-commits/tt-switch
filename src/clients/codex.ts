import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse, patch, stringify } from "@decimalturn/toml-patch";
import { atomicWrite, backupFile } from "../core/fsutil.js";
import {
  type FoundServer,
  isRecord,
  legacyKeysIn,
  type McpServerEntry,
  SERVER_KEY,
  type ServeEntry,
  sameData,
  stringMap,
  type WriteOptions,
  type WriteResult,
} from "./common.js";

/**
 * Codex MCP config (ADR 0003).
 * Source: https://developers.openai.com/codex/mcp and /codex/config-advanced (checked 2026-12-09):
 *  - ~/.codex/config.toml, or $CODEX_HOME/config.toml; tables [mcp_servers.<name>]
 *  - project scope: <project>/.codex/config.toml (trusted projects only)
 *  - stdio: command, args, env, env_vars, cwd; HTTP: url, http_headers, env_http_headers, bearer_token_env_var
 *  - enabled = false keeps the entry without starting it. There is no `type` field.
 * Edits go through toml-patch so comments, formatting and every other table are kept.
 */

export const CODEX_BACKUP_LABEL = "codex-config.toml";

export function codexHome(): string {
  return process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
}

export function codexConfigPath(): string {
  return path.join(codexHome(), "config.toml");
}

function readToml(file: string): { text: string; data: Record<string, unknown> } {
  if (!fs.existsSync(file)) return { text: "", data: {} };
  const text = fs.readFileSync(file, "utf8");
  try {
    return { text, data: parse(text) as Record<string, unknown> };
  } catch (e) {
    // Never echo the file: it may hold other servers' secrets.
    throw new Error(`Cannot parse ${file} as TOML (${(e as Error).message.split("\n")[0]}). Not touching it.`);
  }
}

function serversOf(data: Record<string, unknown>): Record<string, unknown> {
  return isRecord(data.mcp_servers) ? data.mcp_servers : {};
}

/** Convert a native Codex entry into the shared shape. */
export function normalizeCodexEntry(raw: unknown): McpServerEntry {
  if (!isRecord(raw)) return { unsupported: "entry is not a table" };
  const e: McpServerEntry = {};
  if (typeof raw.command === "string") {
    e.type = "stdio";
    e.command = raw.command;
    e.args = Array.isArray(raw.args) ? raw.args.map(String) : [];
    e.env = stringMap(raw.env);
    if (typeof raw.cwd === "string") e.cwd = raw.cwd;
  } else if (typeof raw.url === "string") {
    e.type = "http";
    e.url = raw.url;
    e.headers = stringMap(raw.http_headers);
    if (raw.bearer_token_env_var !== undefined || raw.env_http_headers !== undefined)
      e.unsupported = "auth comes from environment variables (bearer_token_env_var / env_http_headers); add it with `provider add` instead";
    if (raw.http_headers_helper !== undefined) e.unsupported = "headers come from http_headers_helper, which TT Switch does not run";
  }
  if (raw.enabled === false) e.enabled = false;
  return e;
}

/** MCP servers Codex reads: user config, plus <project>/.codex/config.toml when `projectDir` is given. */
export function readCodexServers(opts: { file?: string; projectDir?: string } = {}): FoundServer[] {
  const out: FoundServer[] = [];
  const add = (file: string, scope: string) => {
    for (const [name, raw] of Object.entries(serversOf(readToml(file).data))) out.push({ name, scope, entry: normalizeCodexEntry(raw) });
  };
  add(opts.file ?? codexConfigPath(), "user");
  if (opts.projectDir) add(path.join(path.resolve(opts.projectDir), ".codex", "config.toml"), "project");
  return out;
}

/** Our entry in Codex's format: keep the user's extra keys (timeouts, approvals, ...), replace how it starts. */
function codexEntry(serve: ServeEntry, prev: unknown): Record<string, unknown> {
  const next: Record<string, unknown> = isRecord(prev) ? { ...prev } : {};
  delete next.url;
  next.command = serve.command;
  next.args = serve.args;
  if (Object.keys(serve.env).length) next.env = { ...serve.env };
  else delete next.env;
  return next;
}

/** `[mcp_servers.tt-switch]` as its own table, like `codex mcp add` writes it. */
function renderSection(entry: Record<string, unknown>): string {
  const { env, ...rest } = entry;
  let s = `[mcp_servers.${SERVER_KEY}]\n${stringify(rest)}`;
  if (isRecord(env) && Object.keys(env).length) s += `\n[mcp_servers.${SERVER_KEY}.env]\n${stringify(env)}`;
  return s;
}

/**
 * Text of a Codex config with `servers[SERVER_KEY]` set to `entry` (or removed when null), and the tables
 * named in `remove` (old "every-free-api" / "agent-switch" entries) dropped. Throws if the result would not round-trip.
 */
export function editCodexToml(text: string, entry: Record<string, unknown> | null, remove: readonly string[] = []): string {
  const data = text.trim() ? (parse(text) as Record<string, unknown>) : {};
  const servers = { ...serversOf(data) };
  for (const k of remove) delete servers[k];
  const withoutOld: Record<string, unknown> = { ...data };
  if (isRecord(data.mcp_servers)) withoutOld.mcp_servers = { ...servers };
  const had = SERVER_KEY in servers;
  if (entry) servers[SERVER_KEY] = entry;
  else delete servers[SERVER_KEY];
  const expected: Record<string, unknown> = { ...data };
  if (entry || Object.keys(servers).length || isRecord(data.mcp_servers)) expected.mcp_servers = servers;

  const candidates: (() => string)[] = [];
  if (entry && !had) {
    // New server: append a table at the end; nothing else in the file moves (old tables are removed first).
    candidates.push(() => {
      const body = (remove.length ? patch(text, withoutOld) : text).replace(/\s*$/, "");
      return `${body}${body ? "\n\n" : ""}${renderSection(entry)}`;
    });
  }
  candidates.push(() => patch(text, expected));
  for (const make of candidates) {
    try {
      const next = make();
      if (sameData(parse(next), expected)) return next;
    } catch {
      /* try the next way */
    }
  }
  throw new Error("Could not edit the Codex config without changing other content. Not touching it.");
}

function update(mutate: (prev: unknown) => Record<string, unknown> | null | false, opts: WriteOptions): WriteResult {
  const file = opts.file ?? codexConfigPath();
  if (!opts.file && !fs.existsSync(path.dirname(file)))
    throw new Error(`Codex config folder ${path.dirname(file)} not found. Install Codex first, or set CODEX_HOME.`);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { text, data } = readToml(file);
    const servers = serversOf(data);
    const legacy = legacyKeysIn(servers);
    // No entry under the new name yet: start from the old one, so the user's extra keys carry over.
    const prev = SERVER_KEY in servers ? servers[SERVER_KEY] : legacy.length ? servers[legacy[0]] : undefined;
    let next = mutate(prev);
    if (next === false) {
      if (!legacy.length) return { file, changed: false, backup: null };
      // Nothing to change in the entry itself: keep it (moved to the new name) and only drop the old table.
      next = prev as Record<string, unknown>;
    }
    const removedLegacy = legacy.length ? { removedLegacy: legacy } : {};
    if (opts.dryRun) return { file, changed: true, backup: null, ...removedLegacy };
    const out = editCodexToml(text, next, legacy);
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== text) continue; // Codex rewrote it under us; re-read
    const backup = backupFile(file, opts.backupDir, { label: CODEX_BACKUP_LABEL });
    atomicWrite(file, out, 0o600);
    return { file, changed: true, backup, ...removedLegacy };
  }
  throw new Error(`${file} kept changing while writing; try again with Codex closed.`);
}

/** Add or update our entry; an old "every-free-api" or "agent-switch" table is removed in the same write and its extra keys kept. */
export function installCodexServer(serve: ServeEntry, opts: WriteOptions): WriteResult {
  return update((prev) => {
    const next = codexEntry(serve, prev);
    return prev !== undefined && sameData(prev, next) ? false : next;
  }, opts);
}

/** Remove our entry and any old "every-free-api" or "agent-switch" table. */
export function uninstallCodexServer(opts: WriteOptions): WriteResult {
  return update((prev) => (prev === undefined ? false : null), opts);
}

/** What install would put in config.toml (for --dry-run). */
export function previewCodexEntry(serve: ServeEntry): string {
  return renderSection(codexEntry(serve, undefined));
}
