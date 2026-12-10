import { redactString } from "../core/redact.js";
import type { CallResult, Sourced, TestResult } from "../core/types.js";

/** Shared helpers for the HTTP tool-platform adapters (Treg, Monid, o11, ToolRouter). */

export type FetchFn = typeof fetch;

export const MAX_RESULT_CHARS = 100_000;
export const USER_AGENT = "every-free-api/0.1";
const JSON_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object"]);

/** Parameter shape used by Treg and o11 contracts: `{type, required, note, enum, example}`. */
export interface ContractParam {
  type?: string;
  required?: boolean;
  note?: string;
  enum?: unknown[];
  example?: unknown;
  format?: string;
}

export function paramSchema(p: ContractParam): Record<string, unknown> {
  const s: Record<string, unknown> = {};
  if (p.type && JSON_TYPES.has(p.type)) s.type = p.type;
  if (p.note) s.description = p.note;
  if (Array.isArray(p.enum)) s.enum = p.enum;
  if (p.example !== undefined) s.examples = [p.example];
  return s;
}

export function truncate(text: string): string {
  return text.length > MAX_RESULT_CHARS ? text.slice(0, MAX_RESULT_CHARS) + `\n…[truncated ${text.length - MAX_RESULT_CHARS} chars]` : text;
}

export function errorResult(message: string, extra: Partial<CallResult> = {}): CallResult {
  const safe = redactString(message);
  return { ok: false, error: safe, content: [{ type: "text", text: safe }], ...extra };
}

export function textResult(ok: boolean, text: string, extra: Partial<CallResult> = {}): CallResult {
  return { ok, content: [{ type: "text", text: redactString(truncate(text)) }], ...extra };
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    label: string,
  ) {
    super(`${label} -> HTTP ${status}: ${redactString(body.slice(0, 300))}`);
  }
}

export interface JsonRequest {
  method?: "GET" | "POST";
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/** Small JSON client: bearer auth, timeout, redacted errors. */
export class JsonHttp {
  constructor(
    private readonly name: string,
    readonly base: string,
    private readonly fetchFn: FetchFn,
    private readonly timeoutMs: number,
  ) {}

  async raw(path: string, req: JsonRequest = {}): Promise<{ status: number; ok: boolean; text: string; headers: Headers }> {
    const headers: Record<string, string> = { accept: "application/json", "user-agent": USER_AGENT, ...req.headers };
    if (req.token) headers.authorization = `Bearer ${req.token}`;
    if (req.body !== undefined) headers["content-type"] = "application/json";
    const res = await this.fetchFn(this.base + path, {
      method: req.method ?? (req.body !== undefined ? "POST" : "GET"),
      headers,
      body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      signal: req.signal ?? AbortSignal.timeout(this.timeoutMs),
    });
    return { status: res.status, ok: res.ok, text: await res.text(), headers: res.headers };
  }

  async json<T>(path: string, req: JsonRequest = {}): Promise<T> {
    const r = await this.raw(path, req);
    if (!r.ok) throw new HttpError(r.status, r.text, `${this.name} ${path.split("?")[0]}`);
    return JSON.parse(r.text) as T;
  }
}

export function isNotFound(e: unknown): boolean {
  return e instanceof HttpError && e.status === 404;
}

/** The provider already exists, so the fix is `provider set <id>` (not `provider add`, which would fail). */
export function missingKey(provider: string): string {
  return `No API key configured for provider "${provider}". The user can add one with: every-free-api provider set ${provider} --key-stdin`;
}

/** True for an HTTP 401: the provider rejected the key. */
export function isAuthRejected(e: unknown): e is HttpError {
  return e instanceof HttpError && e.status === 401;
}

/** Connection test result for a thrown error: auth_failed on HTTP 401, otherwise network_error. Redacted. */
export function testFailure(e: unknown): TestResult {
  if (isAuthRejected(e)) return { ok: false, status: "auth_failed", keyChecked: true, message: `API key rejected (HTTP ${e.status})` };
  return { ok: false, status: "network_error", keyChecked: false, message: redactString((e as Error).message) };
}

/** Reachable, but no key: search works, calls will fail. */
export function noKeyResult(message: string, details: Record<string, unknown>): TestResult {
  return { ok: true, status: "warning_no_key", keyChecked: false, message, details: { ...details, keyConfigured: false } };
}

export function liveUsd(value: number, note: string): Sourced<number> {
  return { value, source: "official-live", note, checkedAt: new Date().toISOString() };
}
