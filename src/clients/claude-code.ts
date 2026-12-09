import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWrite, backupFile } from "../core/fsutil.js";

/**
 * Claude Code MCP config.
 * Source: https://code.claude.com/docs/en/mcp.md and /claude-directory.md (checked 2026-12-09):
 *  - user scope:    ~/.claude.json  -> top-level "mcpServers"
 *  - local scope:   ~/.claude.json  -> projects["<abs path>"].mcpServers
 *  - project scope: <project>/.mcp.json -> "mcpServers"
 *  - CLAUDE_CONFIG_DIR moves .claude.json into that directory.
 */

export interface ClaudeServerEntry {
  type?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  [k: string]: unknown;
}

export interface FoundServer {
  name: string;
  scope: "user" | "local" | "project";
  entry: ClaudeServerEntry;
}

export const SERVER_KEY = "agent-switch";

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

/** True if an entry launches Agent Switch itself (never import it, that would loop). */
export function isAgentSwitchEntry(name: string, e: ClaudeServerEntry): boolean {
  if (name === SERVER_KEY) return true;
  const cmd = [e.command ?? "", ...(e.args ?? [])].join(" ");
  return /agent-switch/.test(cmd) && /\bserve\b/.test(cmd);
}

export interface WriteResult {
  file: string;
  changed: boolean;
  backup: string | null;
}

/**
 * Read-modify-write ~/.claude.json at user scope. Backs up first, writes atomically, keeps the file
 * mode and every other key. Retries if Claude Code rewrote the file between our read and write.
 */
function updateUserServers(
  mutate: (servers: Record<string, ClaudeServerEntry>) => boolean,
  opts: { file?: string; backupDir: string; dryRun?: boolean },
): WriteResult {
  const file = opts.file ?? claudeJsonPath();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { text, data } = readClaudeJson(file);
    const servers = { ...asServers(data.mcpServers) };
    if (!mutate(servers)) return { file, changed: false, backup: null };
    if (opts.dryRun) return { file, changed: true, backup: null };
    const next = JSON.stringify({ ...data, mcpServers: servers }, null, 2);
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== text) continue; // changed under us; re-read
    const backup = backupFile(file, opts.backupDir);
    atomicWrite(file, next, 0o600);
    return { file, changed: true, backup };
  }
  throw new Error(`${file} kept changing while writing; try again with Claude Code closed.`);
}

export function installServer(entry: ClaudeServerEntry, opts: { file?: string; backupDir: string; dryRun?: boolean }): WriteResult {
  return updateUserServers((servers) => {
    if (JSON.stringify(servers[SERVER_KEY]) === JSON.stringify(entry)) return false;
    servers[SERVER_KEY] = entry;
    return true;
  }, opts);
}

export function uninstallServer(opts: { file?: string; backupDir: string; dryRun?: boolean }): WriteResult {
  return updateUserServers((servers) => {
    if (!(SERVER_KEY in servers)) return false;
    delete servers[SERVER_KEY];
    return true;
  }, opts);
}
