import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { ensureDir } from "./fsutil.js";
import { redact } from "./redact.js";
import type { ToolInfo } from "./types.js";

export interface RequestRow {
  id: string;
  ts: string;
  updated_at: string;
  target: string;
  args_hash: string;
  status: "running" | "ok" | "failed" | "unknown";
  attempts: number;
  result: string | null;
}

/**
 * SQLite storage: tool index with FTS5 keyword search, and the call log.
 * The only module that touches node:sqlite, so it can be swapped later.
 */
export class Storage {
  readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") ensureDir(path.dirname(file));
    this.db = new DatabaseSync(file);
    if (file !== ":memory:") fs.chmodSync(file, 0o600); // call log lives here
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS tools (
        rowid INTEGER PRIMARY KEY,
        provider TEXT NOT NULL,
        name TEXT NOT NULL,
        data TEXT NOT NULL,
        indexed_at TEXT NOT NULL,
        UNIQUE(provider, name)
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS tools_fts USING fts5(
        name, title, description, tags, provider UNINDEXED,
        tokenize = 'unicode61 remove_diacritics 2'
      );
      CREATE TABLE IF NOT EXISTS calls (
        id INTEGER PRIMARY KEY,
        ts TEXT NOT NULL,
        provider TEXT NOT NULL,
        tool TEXT NOT NULL,
        status TEXT NOT NULL,          -- ok | error | blocked
        reason TEXT,
        cost_usd REAL,
        cost_source TEXT,
        duration_ms INTEGER,
        args TEXT                      -- redacted JSON
      );
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY,             -- request id (caller-supplied or generated)
        ts TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        target TEXT NOT NULL,            -- capability id or tool id
        args_hash TEXT NOT NULL,
        status TEXT NOT NULL,            -- running | ok | failed | unknown
        attempts INTEGER NOT NULL DEFAULT 0,
        result TEXT                      -- JSON of the final answer (for replay)
      );
    `);
    const cols = (this.db.prepare("PRAGMA table_info(calls)").all() as Array<{ name: string }>).map((c) => c.name);
    if (!cols.includes("request_id")) this.db.exec("ALTER TABLE calls ADD COLUMN request_id TEXT");
    if (!cols.includes("attempt")) this.db.exec("ALTER TABLE calls ADD COLUMN attempt INTEGER");
  }

  close(): void {
    this.db.close();
  }

  /** Replace every indexed tool of `provider` with `tools`. */
  replaceProviderTools(provider: string, tools: ToolInfo[]): void {
    this.db.exec("BEGIN");
    try {
      const old = this.db.prepare("SELECT rowid FROM tools WHERE provider = ?").all(provider) as Array<{ rowid: number }>;
      const delFts = this.db.prepare("DELETE FROM tools_fts WHERE rowid = ?");
      for (const r of old) delFts.run(r.rowid);
      this.db.prepare("DELETE FROM tools WHERE provider = ?").run(provider);
      for (const t of tools) this.insertTool(provider, t);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Insert or update single tools (used to cache remote search results). */
  upsertTools(provider: string, tools: ToolInfo[]): void {
    this.db.exec("BEGIN");
    try {
      for (const t of tools) {
        const row = this.db.prepare("SELECT rowid FROM tools WHERE provider = ? AND name = ?").get(provider, t.name) as
          | { rowid: number }
          | undefined;
        if (row) {
          this.db.prepare("DELETE FROM tools_fts WHERE rowid = ?").run(row.rowid);
          this.db.prepare("DELETE FROM tools WHERE rowid = ?").run(row.rowid);
        }
        this.insertTool(provider, t);
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  private insertTool(provider: string, t: ToolInfo): void {
    const res = this.db
      .prepare("INSERT INTO tools (provider, name, data, indexed_at) VALUES (?, ?, ?, ?)")
      .run(provider, t.name, JSON.stringify(t), new Date().toISOString());
    this.db
      .prepare("INSERT INTO tools_fts (rowid, name, title, description, tags, provider) VALUES (?, ?, ?, ?, ?, ?)")
      .run(Number(res.lastInsertRowid), t.name, t.title ?? "", t.description ?? "", (t.tags ?? []).join(" "), provider);
  }

  getTool(provider: string, name: string): ToolInfo | null {
    const row = this.db.prepare("SELECT data FROM tools WHERE provider = ? AND name = ?").get(provider, name) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as ToolInfo) : null;
  }

  countTools(provider?: string): number {
    const row = (provider
      ? this.db.prepare("SELECT COUNT(*) AS n FROM tools WHERE provider = ?").get(provider)
      : this.db.prepare("SELECT COUNT(*) AS n FROM tools").get()) as { n: number };
    return Number(row.n);
  }

  /**
   * Keyword search. FTS5 with prefix terms OR-ed together and BM25 ranking (name weighted highest);
   * falls back to LIKE for text FTS5 can't tokenize well (e.g. CJK without spaces).
   */
  search(query: string, opts: { limit: number; providers?: string[] }): Array<{ provider: string; tool: ToolInfo; score: number }> {
    const terms = query
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .slice(0, 12);
    if (terms.length === 0) return [];
    const allowed = opts.providers ? new Set(opts.providers) : null;
    const match = terms.map((t) => `"${t.replace(/"/g, '""')}"*`).join(" OR ");
    let rows = this.db
      .prepare(
        `SELECT t.provider AS provider, t.data AS data, bm25(tools_fts, 8.0, 4.0, 1.0, 2.0) AS score
         FROM tools_fts JOIN tools t ON t.rowid = tools_fts.rowid
         WHERE tools_fts MATCH ? ORDER BY score LIMIT ?`,
      )
      .all(match, opts.limit * 4) as Array<{ provider: string; data: string; score: number }>;
    if (rows.length === 0) {
      const like = terms.map(() => "(t.name LIKE ? OR t.data LIKE ?)").join(" OR ");
      const params = terms.flatMap((t) => [`%${t}%`, `%${t}%`]);
      rows = this.db
        .prepare(`SELECT t.provider AS provider, t.data AS data, 0 AS score FROM tools t WHERE ${like} LIMIT ?`)
        .all(...params, opts.limit * 4) as Array<{ provider: string; data: string; score: number }>;
    }
    return rows
      .filter((r) => !allowed || allowed.has(r.provider))
      .slice(0, opts.limit)
      .map((r) => ({ provider: r.provider, tool: JSON.parse(r.data) as ToolInfo, score: -Number(r.score) }));
  }

  logCall(e: {
    provider: string;
    tool: string;
    status: "ok" | "error" | "blocked";
    reason?: string;
    costUsd?: number | null;
    costSource?: string;
    durationMs?: number;
    args?: unknown;
    requestId?: string;
    attempt?: number;
  }): void {
    this.db
      .prepare(
        "INSERT INTO calls (ts, provider, tool, status, reason, cost_usd, cost_source, duration_ms, args, request_id, attempt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        new Date().toISOString(),
        e.provider,
        e.tool,
        e.status,
        e.reason ? String(redact(e.reason)) : null,
        e.costUsd ?? null,
        e.costSource ?? null,
        e.durationMs ?? null,
        e.args === undefined ? null : JSON.stringify(redact(e.args)),
        e.requestId ?? null,
        e.attempt ?? null,
      );
  }

  /** USD spent (reported or estimated) since `sinceIso` (all time if undefined). */
  spentUsd(sinceIso?: string): number {
    const row = (sinceIso
      ? this.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS s FROM calls WHERE ts >= ?").get(sinceIso)
      : this.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS s FROM calls").get()) as { s: number };
    return Number(row.s);
  }

  getRequest(id: string): RequestRow | null {
    return (this.db.prepare("SELECT * FROM requests WHERE id = ?").get(id) as RequestRow | undefined) ?? null;
  }

  /** Claim a request id. Returns false if it already exists (caller must inspect it). */
  startRequest(id: string, target: string, argsHash: string): boolean {
    const now = new Date().toISOString();
    const r = this.db
      .prepare("INSERT OR IGNORE INTO requests (id, ts, updated_at, target, args_hash, status) VALUES (?, ?, ?, ?, ?, 'running')")
      .run(id, now, now, target, argsHash);
    return Number(r.changes) === 1;
  }

  /** Re-open a failed request for another try (keeps the attempt counter). */
  reopenRequest(id: string): void {
    this.db.prepare("UPDATE requests SET status = 'running', updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  }

  finishRequest(id: string, status: "ok" | "failed" | "unknown", attempts: number, result: unknown): void {
    this.db
      .prepare("UPDATE requests SET status = ?, attempts = ?, result = ?, updated_at = ? WHERE id = ?")
      .run(status, attempts, JSON.stringify(redact(result)), new Date().toISOString(), id);
  }

  recentCalls(limit = 20): Array<Record<string, unknown>> {
    return this.db.prepare("SELECT * FROM calls ORDER BY id DESC LIMIT ?").all(limit) as Array<Record<string, unknown>>;
  }
}
