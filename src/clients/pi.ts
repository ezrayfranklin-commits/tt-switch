import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
 * Pi MCP config (ADR 0003).
 * Source: pi-coding-agent docs/mcp.md, docs/environment-variables.md and schemas/mcp.schema.json (pi 1.8.0, checked 2026-12-09):
 *  - user scope: ~/.pi/agent/mcp.json, or $PI_CODING_AGENT_DIR/mcp.json; key "mcpServers"
 *  - project scope: <project>/.pi/mcp.json (trusted projects only)
 *  - stdio: command, args, env, cwd; HTTP: url, headers, oauth, auth. SSE is not supported.
 *  - env/header values may use ${NAME} or !command, which Pi expands at start.
 */

export const PI_BACKUP_LABEL = "pi-mcp.json";

export function piAgentDir(): string {
  return process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
}

export function piMcpPath(): string {
  return path.join(piAgentDir(), "mcp.json");
}

function readJsonObject(file: string): { text: string; data: Record<string, unknown> } {
  if (!fs.existsSync(file)) return { text: "", data: {} };
  const text = fs.readFileSync(file, "utf8");
  if (!text.trim()) return { text, data: {} };
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    throw new Error(`Cannot parse ${file}: ${(e as Error).message}. Not touching it.`);
  }
  if (!isRecord(data)) throw new Error(`${file} is not a JSON object. Not touching it.`);
  if (data.mcpServers !== undefined && !isRecord(data.mcpServers)) throw new Error(`${file}: "mcpServers" is not an object. Not touching it.`);
  return { text, data };
}

const usesExpansion = (m: Record<string, string> | undefined) => Object.values(m ?? {}).some((v) => /\$\{[^}]+\}/.test(v) || v.startsWith("!"));

export function normalizePiEntry(raw: unknown): McpServerEntry {
  if (!isRecord(raw)) return { unsupported: "entry is not an object" };
  const e: McpServerEntry = {};
  if (typeof raw.command === "string") {
    e.type = "stdio";
    e.command = raw.command.replace(/^~\//, `${os.homedir()}/`);
    e.args = Array.isArray(raw.args) ? raw.args.map(String) : [];
    e.env = stringMap(raw.env);
    if (typeof raw.cwd === "string") e.cwd = raw.cwd;
  } else if (typeof raw.url === "string") {
    e.type = "http";
    e.url = raw.url;
    e.headers = stringMap(raw.headers);
    if (raw.oauth !== undefined || raw.auth !== undefined) e.unsupported = "uses Pi OAuth or provider-token auth, which TT Switch cannot reuse";
  } else {
    e.unsupported = "project override without command or url";
  }
  if (!e.unsupported && (usesExpansion(e.env) || usesExpansion(e.headers)))
    e.unsupported = "env or header values use ${NAME} or !command, which TT Switch does not expand";
  if (raw.enabled === false) e.enabled = false;
  return e;
}

/** MCP servers Pi reads: user mcp.json, plus <project>/.pi/mcp.json when `projectDir` is given. */
export function readPiServers(opts: { file?: string; projectDir?: string } = {}): FoundServer[] {
  const out: FoundServer[] = [];
  const add = (file: string, scope: string) => {
    const { data } = readJsonObject(file);
    for (const [name, raw] of Object.entries(isRecord(data.mcpServers) ? data.mcpServers : {})) out.push({ name, scope, entry: normalizePiEntry(raw) });
  };
  add(opts.file ?? piMcpPath(), "user");
  if (opts.projectDir) add(path.join(path.resolve(opts.projectDir), ".pi", "mcp.json"), "project");
  return out;
}

function piEntry(serve: ServeEntry, prev: unknown): Record<string, unknown> {
  const next: Record<string, unknown> = isRecord(prev) ? { ...prev } : {};
  for (const k of ["url", "headers", "oauth", "auth", "type"]) delete next[k];
  next.command = serve.command;
  next.args = serve.args;
  if (Object.keys(serve.env).length) next.env = { ...serve.env };
  else delete next.env;
  return next;
}

function update(mutate: (prev: unknown) => Record<string, unknown> | null | false, opts: WriteOptions): WriteResult {
  const file = opts.file ?? piMcpPath();
  if (!opts.file && !fs.existsSync(path.dirname(file)))
    throw new Error(`Pi config folder ${path.dirname(file)} not found. Install Pi first, or set PI_CODING_AGENT_DIR.`);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { text, data } = readJsonObject(file);
    const servers = { ...(isRecord(data.mcpServers) ? data.mcpServers : {}) };
    const legacy = legacyKeysIn(servers);
    // No entry under the new name yet: start from the old one, so the user's extra keys carry over.
    const prev = SERVER_KEY in servers ? servers[SERVER_KEY] : legacy.length ? servers[legacy[0]] : undefined;
    let next = mutate(prev);
    if (next === false) {
      if (!legacy.length) return { file, changed: false, backup: null };
      next = prev as Record<string, unknown>; // entry already right: only move it off the old name
    }
    const removedLegacy = legacy.length ? { removedLegacy: legacy } : {};
    if (opts.dryRun) return { file, changed: true, backup: null, ...removedLegacy };
    for (const k of legacy) delete servers[k];
    if (next) servers[SERVER_KEY] = next;
    else delete servers[SERVER_KEY];
    // Keep the user's indentation, like `pi mcp add` does.
    const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? "  ";
    const out = `${JSON.stringify({ ...data, mcpServers: servers }, null, indent)}\n`;
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== text) continue;
    const backup = backupFile(file, opts.backupDir, { label: PI_BACKUP_LABEL });
    atomicWrite(file, out, 0o600);
    return { file, changed: true, backup, ...removedLegacy };
  }
  throw new Error(`${file} kept changing while writing; try again with Pi closed.`);
}

/** Add or update our entry; an old "every-free-api" or "agent-switch" entry is removed in the same write and its extra keys kept. */
export function installPiServer(serve: ServeEntry, opts: WriteOptions): WriteResult {
  return update((prev) => {
    const next = piEntry(serve, prev);
    return prev !== undefined && sameData(prev, next) ? false : next;
  }, opts);
}

/** Remove our entry and any old "every-free-api" or "agent-switch" entry. */
export function uninstallPiServer(opts: WriteOptions): WriteResult {
  return update((prev) => (prev === undefined ? false : null), opts);
}

export function previewPiEntry(serve: ServeEntry): string {
  return JSON.stringify({ mcpServers: { [SERVER_KEY]: piEntry(serve, undefined) } }, null, 2);
}
