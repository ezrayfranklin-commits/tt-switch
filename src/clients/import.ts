import { setSecret, upsertProvider } from "../core/config.js";
import type { AppConfig, ProviderConfig, UpstreamTransport } from "../core/types.js";
import { type FoundServer, isAgentSwitchEntry } from "./claude-code.js";

export interface ImportReport {
  imported: Array<{ id: string; from: string; transport: string }>;
  skipped: Array<{ name: string; reason: string }>;
}

export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 40);
  return s || "server";
}

function toTransport(f: FoundServer): UpstreamTransport | string {
  const e = f.entry;
  const type = (e.type ?? (e.command ? "stdio" : e.url ? "http" : "")).toLowerCase();
  if (type === "stdio") return e.command ? { type: "stdio", command: e.command, args: Array.isArray(e.args) ? e.args.map(String) : [] } : "stdio entry without command";
  if (type === "http" || type === "streamable-http") return e.url ? { type: "http", url: e.url } : "http entry without url";
  if (type === "sse") return e.url ? { type: "sse", url: e.url } : "sse entry without url";
  return `transport "${type || "?"}" not supported in v0.1`;
}

/**
 * Turn Claude Code MCP servers into "mcp" providers. Env vars and headers (which often hold keys)
 * go to secrets.json, never config.json. Billing stays unknown until the user marks it.
 * Re-importing the same server updates it in place.
 */
export function importClaudeServers(cfg: AppConfig, found: FoundServer[], opts: { dryRun?: boolean } = {}): ImportReport {
  const report: ImportReport = { imported: [], skipped: [] };
  for (const f of found) {
    if (isAgentSwitchEntry(f.name, f.entry)) {
      report.skipped.push({ name: f.name, reason: "this is Agent Switch itself" });
      continue;
    }
    const transport = toTransport(f);
    if (typeof transport === "string") {
      report.skipped.push({ name: f.name, reason: transport });
      continue;
    }
    const from = `claude-code:${f.scope}:${f.name}`;
    let id = slugify(f.name);
    const existing = cfg.providers.find((p) => p.id === id);
    if (existing && existing.importedFrom !== from) {
      let n = 2;
      while (cfg.providers.some((p) => p.id === `${id}-${n}`)) n++;
      id = `${id}-${n}`;
    }
    const prev = cfg.providers.find((p) => p.id === id);
    const secretsKey = `upstream:${id}`;
    const hasSecrets = Boolean(f.entry.env && Object.keys(f.entry.env).length) || Boolean(f.entry.headers && Object.keys(f.entry.headers).length);
    const provider: ProviderConfig = {
      id,
      name: f.name,
      kind: "mcp",
      enabled: prev?.enabled ?? true,
      billing: prev?.billing,
      authorization: prev?.authorization ?? { allowPaid: false },
      transport,
      upstreamSecretsKey: hasSecrets ? secretsKey : undefined,
      importedFrom: from,
      createdAt: prev?.createdAt ?? new Date().toISOString(),
    };
    if (!opts.dryRun) {
      if (hasSecrets) setSecret(secretsKey, { env: { ...(f.entry.env ?? {}) }, headers: { ...(f.entry.headers ?? {}) } });
      upsertProvider(cfg, provider);
    }
    report.imported.push({ id, from, transport: transport.type });
  }
  return report;
}
