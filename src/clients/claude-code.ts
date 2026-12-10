import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWrite, backupFile } from "../core/fsutil.js";
import { type FoundServer, isOwnEntry, legacyKeysIn, type McpServerEntry, SERVER_KEY, type WriteOptions, type WriteResult } from "./common.js";

/**
 * Claude Code MCP config.
 * Source: https://code.claude.com/docs/en/mcp.md and /claude-directory.md (checked 2026-12-09):
 *  - user scope:    ~/.claude.json  -> top-level "mcpServers"
 *  - local scope:   ~/.claude.json  -> projects["<abs path>"].mcpServers
 *  - project scope: <project>/.mcp.json -> "mcpServers"
 *  - CLAUDE_CONFIG_DIR moves .claude.json into that directory.
 */

export type ClaudeServerEntry = McpServerEntry;
export type { FoundServer, WriteResult };
export { isOwnEntry, SERVER_KEY };

export function claudeJsonPath(): string {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir ? path.join(dir, ".claude.json") : path.join(os.homedir(), ".claude.json");
}

function readClaudeJson(file: string): { text: string; data: Record<string, unknown> } {
  if (!fs.existsSync(file)) return { text: "", data: {} };
  const text = fs.readFileSync(file, "utf8");
  if (!text.trim()) return { text, data: {} };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`Cannot parse ${file}: ${(e as Error).message}. Not touching it.`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`${file} is not a JSON object. Not touching it.`);
  return { text, data: data as Record<string, unknown> };
}

function asServers(v: unknown): Record<string, ClaudeServerEntry> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, ClaudeServerEntry>) : {};
}

/** Read MCP servers Claude Code knows about: user scope, plus local and project scope for `projectDir`. */
export function readClaudeServers(opts: { file?: string; projectDir?: string } = {}): FoundServer[] {
  const file = opts.file ?? claudeJsonPath();
  const { data } = readClaudeJson(file);
  const out: FoundServer[] = [];
  for (const [name, entry] of Object.entries(asServers(data.mcpServers))) out.push({ name, scope: "user", entry });
  if (opts.projectDir) {
    const abs = path.resolve(opts.projectDir);
    const projects = (data.projects ?? {}) as Record<string, { mcpServers?: unknown }>;
    for (const [name, entry] of Object.entries(asServers(projects[abs]?.mcpServers))) out.push({ name, scope: "local", entry });
    const mcpJson = path.join(abs, ".mcp.json");
    if (fs.existsSync(mcpJson)) {
      const proj = JSON.parse(fs.readFileSync(mcpJson, "utf8")) as { mcpServers?: unknown };
      for (const [name, entry] of Object.entries(asServers(proj.mcpServers))) out.push({ name, scope: "project", entry });
    }
  }
  return out;
}

/**
 * Read-modify-write ~/.claude.json at user scope. Backs up first, writes atomically, keeps the file
 * mode and every other key. Retries if Claude Code rewrote the file between our read and write.
 */
function updateUserServers(
  mutate: (servers: Record<string, ClaudeServerEntry>) => boolean,
  opts: WriteOptions,
): WriteResult {
  const file = opts.file ?? claudeJsonPath();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { text, data } = readClaudeJson(file);
    const servers = { ...asServers(data.mcpServers) };
    const legacy = legacyKeysIn(servers);
    for (const k of legacy) delete servers[k];
    // Removing an old entry is a change on its own.
    if (!mutate(servers) && !legacy.length) return { file, changed: false, backup: null };
    const removedLegacy = legacy.length ? { removedLegacy: legacy } : {};
    if (opts.dryRun) return { file, changed: true, backup: null, ...removedLegacy };
    const next = JSON.stringify({ ...data, mcpServers: servers }, null, 2);
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== text) continue; // changed under us; re-read
    const backup = backupFile(file, opts.backupDir);
    atomicWrite(file, next, 0o600);
    return { file, changed: true, backup, ...removedLegacy };
  }
  throw new Error(`${file} kept changing while writing; try again with Claude Code closed.`);
}

/** Add or update our entry; an old "every-free-api" or "agent-switch" entry is removed in the same write. */
export function installServer(entry: ClaudeServerEntry, opts: WriteOptions): WriteResult {
  return updateUserServers((servers) => {
    if (JSON.stringify(servers[SERVER_KEY]) === JSON.stringify(entry)) return false;
    servers[SERVER_KEY] = entry;
    return true;
  }, opts);
}

/** Remove our entry and any old "every-free-api" or "agent-switch" entry. */
export function uninstallServer(opts: WriteOptions): WriteResult {
  return updateUserServers((servers) => {
    if (!(SERVER_KEY in servers)) return false;
    delete servers[SERVER_KEY];
    return true;
  }, opts);
}
