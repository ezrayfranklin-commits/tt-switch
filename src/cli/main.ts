import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Command, Option } from "commander";
import { createAdapter, getPreset, PRESETS } from "../adapters/index.js";
import { claudeJsonPath, readClaudeServers } from "../clients/claude-code.js";
import { LEGACY_SERVER_KEYS, SERVER_KEY, type ServeEntry } from "../clients/common.js";
import { CLIENT_IDS, CLIENTS, getClient } from "../clients/index.js";
import { stableNodePath } from "../clients/node-path.js";
import { isStandalone, stableBinaryPath, syncBinary } from "../clients/standalone.js";
import { importClaudeServers, importServers } from "../clients/import.js";
import {
  backupsDir,
  configPath,
  deleteSecret,
  describeSecretRef,
  getProvider,
  loadConfig,
  saveConfig,
  setSecret,
  upsertProvider,
  validateProviderId,
} from "../core/config.js";
import { atomicWrite, backupFile, dataDir, ensureDir, HOME_ENV, LEGACY_HOME_ENV, listBackups, prepareDataDir } from "../core/fsutil.js";
import { redact, redactString } from "../core/redact.js";
import { unroutableReason } from "../core/capabilities.js";
import type { CapabilityComparison } from "../core/router.js";
import { explainChoice, STATUS_LABEL } from "../core/routing.js";
import { type Billing, type ProviderConfig, type RoutingStrategy, type SecretRef, STRATEGIES } from "../core/types.js";
import { createGatewayServer } from "../gateway/server.js";
import { logErr, openRuntime } from "./runtime.js";

const out = (s = ""): void => {
  process.stdout.write(s + "\n");
};

/** Machine-readable output for the desktop app and scripts. Always redacted. */
const printJson = (v: unknown): void => out(JSON.stringify(redact(v), null, 2));

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) process.stderr.write("Paste the key, then press Enter and Ctrl-D: ");
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8").trim();
}

function parsePairs(list: string[] | undefined): Record<string, string> {
  const res: Record<string, string> = {};
  for (const item of list ?? []) {
    const i = item.indexOf("=");
    if (i <= 0) throw new Error(`Expected KEY=VALUE, got "${item}"`);
    res[item.slice(0, i)] = item.slice(i + 1);
  }
  return res;
}

const collect = (v: string, prev: string[] = []) => [...prev, v];

const strategyOption = () =>
  new Option("--strategy <name>", "routing strategy (default: your setting, see `every-free-api strategy`)").choices([...STRATEGIES]);

function parseUsd(v: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Expected a USD amount >= 0, got "${v}"`);
  return n;
}

function printComparison(c: CapabilityComparison): void {
  out(`${c.capability} - ${c.title}${c.sideEffect ? " (side effects: no automatic failover)" : ""}`);
  if (!c.routable) out(`NOT ROUTABLE: ${c.unroutableReason}`);
  out(`strategy: ${c.strategy}`);
  const rows = c.candidates.map((x) => [
    x.rank ? String(x.rank) : "-",
    x.toolId,
    x.implementation,
    x.billing === "free" ? "free" : x.priceUsd == null ? "unknown" : `$${x.priceUsd}`,
    x.priceSource,
    STATUS_LABEL[x.status],
  ]);
  const head = ["#", "tool", "upstream", "price", "price source", "status"];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((v, i) => v.padEnd(w[i])).join("  ").trimEnd();
  out(line(head));
  for (const r of rows) out(line(r));
  if (!rows.length) out("(no configured provider offers this capability)");
  const noKey = [...new Set(c.candidates.filter((x) => x.status === "needs_key").map((x) => x.provider))];
  if (noKey.length) out(`需要 Key / key required (compared, never called): ${noKey.join(", ")}`);
  for (const x of c.candidates) if (x.status !== "callable" && x.status !== "needs_key") out(`  ${x.toolId}: ${x.reason}`);
  const b = c.budget;
  out(
    `budget: per call ${b.maxPerCallUsd == null ? "provider limits only" : `$${b.maxPerCallUsd}`}; total ${b.maxTotalUsd == null ? "no cap" : `$${b.maxTotalUsd}/${b.window}, spent $${b.spentUsd}, left $${b.remainingUsd}`}`,
  );
}

/**
 * The command an MCP client should run to start this gateway. The Node path is one that survives Node
 * upgrades (see stableNodePath), unless `node` is given. A custom data dir (EVERY_FREE_API_HOME, or the old AGENT_SWITCH_HOME) is written into the
 * entry, because clients such as Codex do not pass their whole environment to MCP servers.
 *
 * The desktop app's standalone binary has no separate Node or script: the entry runs the copy that
 * `install` keeps in `<data dir>/bin/every-free-api` (see standalone.ts and ADR 0004).
 */
export function serveEntry(node?: string): ServeEntry {
  const env: Record<string, string> = {};
  const home = process.env[HOME_ENV] || process.env[LEGACY_HOME_ENV];
  if (home) env[HOME_ENV] = path.resolve(home); // always under the new name, even if set with the old one
  if (isStandalone()) {
    if (node) throw new Error("--node does not apply to the standalone binary, which has Node built in.");
    return { command: stableBinaryPath(), args: ["serve"], env };
  }
  const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "index.js");
  let command = stableNodePath();
  if (node) {
    command = path.resolve(node);
    if (!fs.existsSync(command)) throw new Error(`Node not found at ${command}.`);
  }
  return { command, args: [cli, "serve"], env };
}

/** " (replaced the old "agent-switch" entry)" when install/uninstall removed entries from before the rename (Agent Switch). */
const legacyNote = (keys: string[] | undefined, verb: string) => (keys?.length ? ` (${verb} the old ${keys.map((k) => `"${k}"`).join(", ")} entry)` : "");

function printProvider(p: ProviderConfig): void {
  const auth = p.authorization.allowPaid ? `paid allowed, max $${p.authorization.maxCostPerCallUsd}/call` : "paid blocked";
  const where = p.transport ? (p.transport.type === "stdio" ? `stdio ${p.transport.command}` : `${p.transport.type} ${p.transport.url}`) : (p.endpoint ?? "");
  out(
    `${p.enabled ? "●" : "○"} ${p.id.padEnd(18)} ${p.kind.padEnd(5)} billing=${(p.billing ?? "default").padEnd(7)} ${auth}; key=${describeSecretRef(p.auth)} ${redactString(where)}`,
  );
}

export async function main(argv: string[]): Promise<void> {
  const program = new Command();
  // Old data dir or env var from when the project was called Agent Switch: notices go to stderr (stdout is the MCP channel in serve mode).
  for (const n of prepareDataDir()) logErr(n);
  program
    .name("every-free-api")
    .description("Every API, free first. One entry for your agents to search and call thousands of tools at the lowest cost. (Short alias: efapi)")
    .version("0.1.0");

  // ---- init
  program
    .command("init")
    .description("Create ~/.every-free-api, add the mock provider and import Claude Code's MCP servers (first run)")
    .option("--no-import", "skip importing Claude Code MCP servers")
    .option("--project <dir>", "also import local/project-scope servers for this project")
    .action((o: { import: boolean; project?: string }) => {
      ensureDir(dataDir());
      const cfg = loadConfig();
      const first = !fs.existsSync(configPath());
      if (!cfg.providers.some((p) => p.kind === "mock")) {
        upsertProvider(cfg, { id: "mock", name: "Mock", kind: "mock", enabled: true, authorization: { allowPaid: false }, createdAt: new Date().toISOString() });
      }
      if (o.import) {
        const found = readClaudeServers({ projectDir: o.project });
        const rep = importClaudeServers(cfg, found);
        out(`Imported ${rep.imported.length} MCP server(s) from Claude Code (${claudeJsonPath()}).`);
        for (const i of rep.imported) out(`  + ${i.id} (${i.transport}, ${i.from})`);
        for (const s of rep.skipped) out(`  - ${s.name}: ${s.reason}`);
      }
      saveConfig(cfg);
      out(`${first ? "Created" : "Updated"} ${configPath()}`);
      out("Next: every-free-api provider list | every-free-api install claude (or codex, pi)");
    });

  // ---- provider
  const provider = program.command("provider").description("Manage providers");

  provider
    .command("presets")
    .description("List provider presets (endpoint, auth method, where to get a key)")
    .option("--json", "JSON output")
    .action((o: { json?: boolean }) => {
      if (o.json) return printJson(PRESETS);
      for (const p of PRESETS) {
        out(`${p.kind}  ${p.name}: ${p.description}`);
        if (p.endpoint) out(`    endpoint: ${p.endpoint}`);
        out(`    auth:     ${p.authMethod}${p.keyEnv ? ` (env ${p.keyEnv})` : ""}`);
        if (p.signupUrl) out(`    get key:  ${p.signupUrl}`);
        if (p.docsUrl) out(`    docs:     ${p.docsUrl}`);
      }
    });

  provider
    .command("add <preset>")
    .description(`Add a provider from a preset: ${PRESETS.map((x) => x.kind).join(" | ")}`)
    .option("--id <id>", "provider id (default: preset name)")
    .option("--name <name>", "display name")
    .option("--endpoint <url>", "override the preset endpoint")
    .option("--key-env <VAR>", "read the key from this environment variable at runtime")
    .option("--key-stdin", "read the key from stdin and store it in ~/.every-free-api/secrets.json (0600)")
    .option("--command <cmd>", "mcp: stdio command")
    .option("--arg <arg>", "mcp: stdio argument (repeatable)", collect)
    .option("--url <url>", "mcp: server URL")
    .addOption(new Option("--transport <t>", "mcp: transport for --url").choices(["http", "sse"]).default("http"))
    .option("--env <KEY=VALUE>", "mcp: env var for the stdio server, stored as a secret (repeatable)", collect)
    .option("--header <KEY=VALUE>", "mcp: HTTP header, stored as a secret (repeatable)", collect)
    .addOption(new Option("--billing <b>", "billing override").choices(["free", "paid", "unknown"]))
    .action(async (presetKind: string, o) => {
      const preset = getPreset(presetKind);
      const cfg = loadConfig();
      const id: string = o.id ?? preset.defaultId;
      validateProviderId(id);
      if (cfg.providers.some((p) => p.id === id)) throw new Error(`Provider "${id}" already exists. Use --id or 'provider remove ${id}'.`);
      let auth: SecretRef = { type: "none" };
      if (o.keyStdin) {
        const key = await readStdin();
        if (!key) throw new Error("No key read from stdin");
        setSecret(`provider:${id}:key`, key);
        auth = { type: "store", key: `provider:${id}:key` };
      } else if (o.keyEnv) auth = { type: "env", name: o.keyEnv };
      else if (preset.keyEnv) auth = { type: "env", name: preset.keyEnv };

      const p: ProviderConfig = {
        id,
        name: o.name ?? preset.name,
        kind: preset.kind,
        enabled: true,
        billing: o.billing as Billing | undefined,
        authorization: { allowPaid: false },
        auth,
        endpoint: o.endpoint ?? preset.endpoint,
        createdAt: new Date().toISOString(),
      };
      if (preset.kind === "mcp") {
        if (o.command) p.transport = { type: "stdio", command: o.command, args: o.arg ?? [] };
        else if (o.url) p.transport = { type: o.transport, url: o.url };
        else throw new Error("mcp preset needs --command or --url");
        const env = parsePairs(o.env);
        const headers = parsePairs(o.header);
        if (Object.keys(env).length || Object.keys(headers).length) {
          p.upstreamSecretsKey = `upstream:${id}`;
          setSecret(p.upstreamSecretsKey, { env, headers });
        }
      }
      upsertProvider(cfg, p);
      saveConfig(cfg);
      out(`Added provider "${id}" (${preset.kind}).`);
      if (preset.signupUrl && auth.type !== "store") out(`Key: ${describeSecretRef(auth)}. Get one at ${preset.signupUrl}`);
      out(`Paid calls are blocked until you run: every-free-api provider set ${id} --allow-paid --max-cost-usd <usd>`);
    });

  provider
    .command("list")
    .description("List configured providers")
    .option("--json", "JSON output")
    .action((o: { json?: boolean }) => {
      const cfg = loadConfig();
      if (o.json) return out(JSON.stringify(redact(cfg.providers), null, 2));
      if (!cfg.providers.length) return out("No providers. Run: every-free-api init");
      cfg.providers.forEach(printProvider);
    });

  provider
    .command("status")
    .description("Providers with key status and supported methods (never prints key values)")
    .option("--json", "JSON output")
    .action((o: { json?: boolean }) => {
      const cfg = loadConfig();
      const rows = cfg.providers.map((p) => {
        const preset = PRESETS.find((x) => x.kind === p.kind);
        let methods: string[] = [];
        let hasKey: boolean | null = null;
        let error: string | undefined;
        try {
          const a = createAdapter(p);
          methods = a.capabilities().methods;
          hasKey = a.hasCredentials ? a.hasCredentials() : null;
        } catch (e) {
          error = (e as Error).message;
        }
        return {
          id: p.id,
          name: p.name,
          kind: p.kind,
          enabled: p.enabled,
          billing: p.billing ?? "default",
          paidAllowed: p.authorization.allowPaid,
          maxCostPerCallUsd: p.authorization.maxCostPerCallUsd ?? null,
          needsKey: Boolean(preset?.keyEnv),
          hasKey,
          keyRef: describeSecretRef(p.auth),
          signupUrl: preset?.signupUrl ?? null,
          endpoint: p.transport ? (p.transport.type === "stdio" ? `stdio ${p.transport.command}` : p.transport.url) : (p.endpoint ?? null),
          canTest: methods.includes("testConnection"),
          canBalance: methods.includes("getBalance"),
          methods,
          importedFrom: p.importedFrom ?? null,
          error,
        };
      });
      if (o.json) return printJson(rows);
      if (!rows.length) return out("No providers. Run: every-free-api init");
      for (const r of rows) out(`${r.enabled ? "●" : "○"} ${r.id.padEnd(18)} key=${r.keyRef}${r.needsKey && !r.hasKey ? " (需要 Key / key required)" : ""} methods=${r.methods.join(",")}`);
    });

  provider
    .command("remove <id>")
    .description("Remove a provider and its stored secrets")
    .action((id: string) => {
      const cfg = loadConfig();
      const p = getProvider(cfg, id);
      cfg.providers = cfg.providers.filter((x) => x.id !== id);
      saveConfig(cfg);
      if (p.auth?.type === "store") deleteSecret(p.auth.key);
      if (p.upstreamSecretsKey) deleteSecret(p.upstreamSecretsKey);
      out(`Removed ${id}.`);
    });

  provider
    .command("set <id>")
    .description("Change billing, paid-call authorization or enabled state")
    .addOption(new Option("--billing <b>", "billing override (manual)").choices(["free", "paid", "unknown", "default"]))
    .option("--allow-paid", "authorize paid calls (needs --max-cost-usd)")
    .option("--no-allow-paid", "block paid calls")
    .option("--max-cost-usd <usd>", "per-call USD ceiling", parseFloat)
    .option("--enable", "enable")
    .option("--disable", "disable")
    .action((id: string, o) => {
      const cfg = loadConfig();
      const p = getProvider(cfg, id);
      if (o.billing) p.billing = o.billing === "default" ? undefined : (o.billing as Billing);
      if (o.maxCostUsd !== undefined) {
        if (!(o.maxCostUsd >= 0)) throw new Error("--max-cost-usd must be a number >= 0");
        p.authorization.maxCostPerCallUsd = o.maxCostUsd;
      }
      if (o.allowPaid === true) {
        if (p.authorization.maxCostPerCallUsd == null) throw new Error("--allow-paid needs --max-cost-usd <usd>");
        p.authorization.allowPaid = true;
      } else if (o.allowPaid === false) p.authorization.allowPaid = false;
      if (o.enable) p.enabled = true;
      if (o.disable) p.enabled = false;
      saveConfig(cfg);
      printProvider(p);
    });

  provider
    .command("test <id>")
    .description("Manual connection test (free, makes no paid calls)")
    .option("--json", "JSON output")
    .action(async (id: string, o: { json?: boolean }) => {
      const p = getProvider(loadConfig(), id);
      const adapter = createAdapter(p);
      if (!adapter.testConnection) return o.json ? printJson({ id, supported: false, ok: false, message: "no connection test available" }) : out(`${id}: no connection test available`);
      const r = await adapter.testConnection();
      await adapter.close?.();
      if (o.json) {
        printJson({ id, supported: true, ...r });
        if (!r.ok) process.exitCode = 1;
        return;
      }
      out(`${r.ok ? "OK  " : "FAIL"} ${id}: ${r.message}`);
      if (r.details) out(JSON.stringify(redact(r.details), null, 2));
      if (!r.ok) process.exitCode = 1;
    });

  provider
    .command("balance <id>")
    .description("Read the provider account balance (free read, needs a key)")
    .option("--json", "JSON output")
    .action(async (id: string, o: { json?: boolean }) => {
      const p = getProvider(loadConfig(), id);
      const adapter = createAdapter(p);
      if (!adapter.getBalance) return o.json ? printJson({ id, supported: false }) : out(`${id}: balance not supported by this provider`);
      try {
        const b = await adapter.getBalance();
        if (o.json) return printJson({ id, supported: true, usd: b.value, source: b.source, note: b.note ?? null, checkedAt: b.checkedAt ?? null });
        out(`${id}: $${b.value} (${b.source}${b.note ? `, ${b.note}` : ""})`);
      } finally {
        await adapter.close?.();
      }
    });

  // ---- import / install / uninstall / restore (claude, codex, pi)
  program
    .command("import")
    .argument("<client>", CLIENT_IDS)
    .description("Import a client's MCP servers as upstream providers (claude, codex or pi)")
    .option("--dry-run", "show what would be imported")
    .option("--project <dir>", "also import project-scope servers for this project")
    .action((clientId: string, o: { dryRun?: boolean; project?: string }) => {
      const client = getClient(clientId);
      const cfg = loadConfig();
      const rep = importServers(cfg, client.read({ projectDir: o.project }), { source: client.source, dryRun: o.dryRun });
      if (!o.dryRun) saveConfig(cfg);
      for (const i of rep.imported) out(`${o.dryRun ? "would import" : "imported"} ${i.id} (${i.transport}, ${i.from})`);
      for (const s of rep.skipped) out(`skipped ${s.name}: ${s.reason}`);
      if (!rep.imported.length && !rep.skipped.length) out(`No MCP servers found in ${client.configFile()}.`);
      if (rep.imported.length) out("Billing of imported servers is unknown, so calls are blocked until you mark them: every-free-api provider set <id> --billing free");
    });

  program
    .command("install")
    .argument("<client>", CLIENT_IDS)
    .description(`Add the "${SERVER_KEY}" MCP server to a client's user config (claude, codex or pi). Backs up first.`)
    .option("--dry-run", "print the entry without writing")
    .option("--node <path>", "Node to run the server with (default: a path that survives Node upgrades)")
    .option("--json", "JSON output")
    .action((clientId: string, o: { dryRun?: boolean; node?: string; json?: boolean }) => {
      const client = getClient(clientId);
      ensureDir(dataDir());
      const entry = serveEntry(o.node);
      if (isStandalone() && !o.dryRun) syncBinary(process.execPath, entry.command);
      const r = client.install(entry, { backupDir: backupsDir(), dryRun: o.dryRun });
      if (o.json) printJson({ client: client.id, action: "install", dryRun: Boolean(o.dryRun), ...r, entry, checkCommand: client.checkCommand });
      else if (o.dryRun) out(r.changed ? `Would write to ${r.file}${legacyNote(r.removedLegacy, "replacing")}:\n${client.preview(entry)}` : `Already installed in ${r.file}.`);
      else if (!r.changed) out(`Already installed in ${r.file}.`);
      else
        out(
          `Installed "${SERVER_KEY}" in ${r.file}${legacyNote(r.removedLegacy, "replaced")}${r.backup ? ` (backup: ${r.backup})` : ""}. Restart ${client.label}, then check with: ${client.checkCommand}`,
        );
    });

  program
    .command("uninstall")
    .argument("<client>", CLIENT_IDS)
    .description(`Remove the "${SERVER_KEY}" MCP server from a client (claude, codex or pi). Backs up first.`)
    .option("--dry-run", "show without writing")
    .option("--json", "JSON output")
    .action((clientId: string, o: { dryRun?: boolean; json?: boolean }) => {
      const client = getClient(clientId);
      const r = client.uninstall({ backupDir: backupsDir(), dryRun: o.dryRun });
      if (o.json) return printJson({ client: client.id, action: "uninstall", dryRun: Boolean(o.dryRun), ...r });
      out(
        !r.changed
          ? "Not installed."
          : o.dryRun
            ? `Would remove from ${r.file}${legacyNote(r.removedLegacy, "including")}`
            : `Removed from ${r.file}${legacyNote(r.removedLegacy, "including")}${r.backup ? ` (backup: ${r.backup})` : ""}`,
      );
    });

  program
    .command("restore")
    .argument("<client>", CLIENT_IDS)
    .description("Put back a client config file from a backup made by install/uninstall (newest by default)")
    .option("--list", "list backups, newest first")
    .option("--from <file>", "restore this backup instead of the newest")
    .option("--json", "JSON output")
    .action((clientId: string, o: { list?: boolean; from?: string; json?: boolean }) => {
      const client = getClient(clientId);
      const backups = listBackups(backupsDir(), client.backupLabel());
      if (o.list) {
        if (o.json) return printJson({ client: client.id, file: client.configFile(), backups });
        if (!backups.length) out(`No backups of ${client.configFile()} in ${backupsDir()}.`);
        for (const b of backups) out(b);
        return;
      }
      const from = o.from ? path.resolve(o.from) : backups[0];
      if (!from) throw new Error(`No backups of ${client.configFile()} in ${backupsDir()}.`);
      if (!backups.includes(from)) throw new Error(`${from} is not a ${client.label} backup in ${backupsDir()}. See: every-free-api restore ${client.id} --list`);
      const file = client.configFile();
      // Back up the current file too, so a restore can itself be undone.
      const current = backupFile(file, backupsDir(), { label: client.backupLabel() });
      atomicWrite(file, fs.readFileSync(from, "utf8"), 0o600);
      if (o.json) return printJson({ client: client.id, action: "restore", file, from, previous: current ?? null });
      out(`Restored ${file} from ${from}${current ? ` (previous version saved as ${current})` : ""}. Restart ${client.label}.`);
    });

  program
    .command("clients")
    .description("MCP clients (claude, codex, pi) and whether Every Free API is installed in each")
    .option("--json", "JSON output")
    .action((o: { json?: boolean }) => {
      const rows = Object.values(CLIENTS).map((c) => {
        const file = c.configFile();
        const base = { id: c.id, label: c.label, supported: true, checkCommand: c.checkCommand, file, configDirExists: fs.existsSync(path.dirname(file)) };
        const backups = listBackups(backupsDir(), c.backupLabel()).length;
        try {
          const user = c.read({}).filter((s) => s.scope === "user");
          const found = user.find((s) => s.name === SERVER_KEY);
          const entry = found ? { type: found.entry.type ?? null, command: found.entry.command ?? null, args: found.entry.args ?? [] } : null;
          // Entries under the old name (Agent Switch); `install` replaces them, `uninstall` removes them.
          const legacy = user.filter((s) => (LEGACY_SERVER_KEYS as readonly string[]).includes(s.name)).map((s) => s.name);
          return { ...base, installed: Boolean(found), entry, legacy, backups, error: null };
        } catch (e) {
          return { ...base, installed: null, entry: null, legacy: [] as string[], backups, error: (e as Error).message };
        }
      });
      if (o.json) return printJson(rows);
      for (const r of rows) {
        const old = r.legacy.length ? `; old entry "${r.legacy.join('", "')}" found, run: every-free-api install ${r.id}` : "";
        out(`${r.id.padEnd(8)} ${r.label.padEnd(12)} ${r.error ? `error: ${r.error}` : r.installed ? `installed (${r.file})` : "not installed"}${old}`);
      }
    });

  // ---- tools (same code path as the MCP meta-tools)
  program
    .command("index [provider]")
    .description("Refresh the local tool index for list-based providers")
    .action(async (id?: string) => {
      const { router, storage } = openRuntime({ verbose: false });
      const r = await router.refreshIndex(id);
      for (const [pid, v] of Object.entries(r)) out(`${v.ok ? "OK  " : "FAIL"} ${pid}: ${v.ok ? `${v.count} tools` : v.error}`);
      await router.close();
      storage.close();
    });

  program
    .command("search <query...>")
    .description("Search tools across providers")
    .option("--provider <id>")
    .option("--limit <n>", "max results", (v) => parseInt(v, 10), 10)
    .option("--json", "JSON output")
    .action(async (q: string[], o: { provider?: string; limit: number; json?: boolean }) => {
      const { router, storage } = openRuntime({ verbose: false });
      const { hits, errors } = await router.search(q.join(" "), { limit: o.limit, provider: o.provider });
      if (o.json) {
        printJson({ query: q.join(" "), hits, errors });
        await router.close();
        storage.close();
        return;
      }
      for (const h of hits) {
        const price = h.priceUsd == null ? `price unknown` : `$${h.priceUsd} ${h.priceModel ?? ""} (${h.priceSource})`;
        out(`${h.id}\n    ${h.billing} · ${price}\n    ${h.description}`);
      }
      for (const [pid, e] of Object.entries(errors)) out(`! ${pid}: ${e}`);
      if (!hits.length) out("No results.");
      await router.close();
      storage.close();
    });

  program
    .command("describe <toolId>")
    .description("Show a tool's schema, billing and price")
    .action(async (id: string) => {
      const { router, storage } = openRuntime({ verbose: false });
      const { tool } = await router.describe(id);
      out(JSON.stringify(tool, null, 2));
      await router.close();
      storage.close();
    });

  program
    .command("call <toolOrCapability>")
    .description("Call a tool ('<provider>/<tool>') or a standard capability (e.g. web.search) through the same policy as the MCP gateway")
    .option("--args <json>", "JSON arguments", "{}")
    .addOption(strategyOption())
    .option("--provider <id>", "for --strategy manual: provider ids in order (repeatable)", collect)
    .option("--request-id <id>", "idempotency id; reuse it to retry without paying twice")
    .action(async (id: string, o: { args: string; strategy?: RoutingStrategy; provider?: string[]; requestId?: string }) => {
      const { router, storage } = openRuntime({ verbose: false });
      const args = JSON.parse(o.args) as Record<string, unknown>;
      const res =
        !id.includes("/") && router.registry.has(id)
          ? await router.callCapability(id, args, { strategy: o.strategy, providers: o.provider, requestId: o.requestId })
          : await router.call(id, args, { requestId: o.requestId });
      for (const c of res.content) out(typeof c.text === "string" ? c.text : JSON.stringify(c));
      if (res.route) {
        process.stderr.write(`[route] ${res.route.reason}\n`);
        for (const a of res.route.attempts) process.stderr.write(`[attempt ${a.attempt}] ${a.toolId} ${a.ok ? "ok" : `${a.state}: ${a.error ?? ""}`}${a.next ? ` -> ${a.next}` : ""}\n`);
      }
      process.stderr.write(`[request] ${res.requestId}${res.replayed ? " (replayed, not re-sent)" : ""}\n`);
      if (res.costUsd) out(`[cost] ${JSON.stringify(res.costUsd)}`);
      if (!res.ok) process.exitCode = 1;
      await router.close();
      storage.close();
    });

  // ---- standard capabilities and routing
  program
    .command("capabilities")
    .description("List standard capabilities (same job, several providers)")
    .option("--json", "JSON output")
    .action((o: { json?: boolean }) => {
      const { router, storage } = openRuntime({ verbose: false });
      if (o.json) {
        printJson(
          router.registry.list().map((c) => ({
            id: c.id,
            title: c.title,
            description: c.description,
            keywords: c.keywords ?? [],
            sideEffect: c.sideEffect,
            safeRetry: c.safeRetry,
            cacheable: c.cacheable,
            routable: unroutableReason(c) === null,
            unroutableReason: unroutableReason(c),
            implementations: c.implementations.map((i) => ({ id: i.id, upstream: i.upstream, platforms: Object.keys(i.providers) })),
          })),
        );
        storage.close();
        return;
      }
      for (const c of router.registry.list()) {
        const impls = c.implementations.map((i) => `${i.id}[${Object.keys(i.providers).join(",")}]`).join(" ");
        const why = unroutableReason(c);
        out(`${c.id.padEnd(24)} ${c.sideEffect ? "side-effect" : "read-only  "} ${c.title}${why ? "  [not routable]" : ""}\n    ${impls || "(no implementation)"}`);
      }
      storage.close();
    });

  program
    .command("compare <capability>")
    .description("Price comparison for a standard capability across all configured providers (no calls made)")
    .addOption(strategyOption())
    .option("--provider <id>", "for --strategy manual: provider ids in order (repeatable)", collect)
    .option("--json", "print JSON")
    .action(async (capId: string, o: { strategy?: RoutingStrategy; provider?: string[]; json?: boolean }) => {
      const { router, storage } = openRuntime({ verbose: false });
      const { plan: _plan, ...c } = await router.compare(capId, { strategy: o.strategy, providers: o.provider });
      if (o.json) out(JSON.stringify(c, null, 2));
      else printComparison(c);
      await router.close();
      storage.close();
    });

  program
    .command("route <capability>")
    .description("Show which provider would be called and in what order (dry run, no calls made)")
    .addOption(strategyOption())
    .option("--provider <id>", "for --strategy manual: provider ids in order (repeatable)", collect)
    .option("--json", "JSON output: the comparison plus the chosen tool and why")
    .action(async (capId: string, o: { strategy?: RoutingStrategy; provider?: string[]; json?: boolean }) => {
      const { router, storage } = openRuntime({ verbose: false });
      const c = await router.compare(capId, { strategy: o.strategy, providers: o.provider });
      if (o.json) {
        const { plan, ...rest } = c;
        const chosen = plan.order[0];
        printJson({
          ...rest,
          chosen: chosen?.toolId ?? null,
          explanation: chosen ? explainChoice(plan, chosen) : `No callable provider for ${capId} under ${c.strategy}.`,
          statusLabels: STATUS_LABEL,
        });
      } else if (!c.plan.order.length) {
        out(`No callable provider for ${capId} under ${c.strategy}.`);
        for (const x of c.candidates) out(`  ${x.toolId}: ${STATUS_LABEL[x.status]} - ${x.reason}`);
        process.exitCode = 1;
      } else {
        out(explainChoice(c.plan, c.plan.order[0]));
        c.plan.order.forEach((x, i) => out(`  ${i + 1}. ${x.toolId} (${x.billing === "free" ? "free" : `$${x.priceUsd} ${x.priceSource}`})`));
        if (c.sideEffect) out("Side-effect capability: only the first provider is tried.");
      }
      await router.close();
      storage.close();
    });

  program
    .command("strategy [name]")
    .description(`Show or set the default routing strategy (${STRATEGIES.join(" | ")}) and provider order`)
    .option("--order <ids>", "comma-separated provider preference order (free-first paid fallback, manual, tie-break); '' to clear")
    .option("--max-attempts <n>", "max providers tried for one read-only capability call", (v) => parseInt(v, 10))
    .option("--json", "JSON output")
    .action((name: string | undefined, o: { order?: string; maxAttempts?: number; json?: boolean }) => {
      const cfg = loadConfig();
      const r = { ...(cfg.routing ?? {}) };
      if (name !== undefined) {
        if (!(STRATEGIES as readonly string[]).includes(name)) throw new Error(`Unknown strategy "${name}". Use one of: ${STRATEGIES.join(", ")}`);
        r.strategy = name as RoutingStrategy;
      }
      if (o.order !== undefined) {
        const ids = o.order.split(",").map((x) => x.trim()).filter(Boolean);
        for (const id of ids) getProvider(cfg, id);
        r.providerOrder = ids.length ? ids : undefined;
      }
      if (o.maxAttempts !== undefined) {
        if (!Number.isInteger(o.maxAttempts) || o.maxAttempts < 1 || o.maxAttempts > 10) throw new Error("--max-attempts must be 1-10");
        r.maxAttempts = o.maxAttempts;
      }
      if (name !== undefined || o.order !== undefined || o.maxAttempts !== undefined) {
        cfg.routing = r;
        saveConfig(cfg);
      }
      if (o.json)
        return printJson({ strategy: r.strategy ?? "free-first", isDefault: !r.strategy, providerOrder: r.providerOrder ?? [], maxAttempts: r.maxAttempts ?? 3, strategies: STRATEGIES });
      out(`strategy: ${r.strategy ?? "free-first"}${r.strategy ? "" : " (default)"}`);
      out(`provider order: ${r.providerOrder?.join(", ") ?? "(config order)"}`);
      out(`max attempts: ${r.maxAttempts ?? 3}`);
    });

  const budget = program.command("budget").description("Global spending limits (on top of each provider's own per-call limit)");
  budget
    .command("show", { isDefault: true })
    .description("Show limits and spend in the current window")
    .option("--json", "JSON output")
    .action((o: { json?: boolean }) => {
      const { router, storage } = openRuntime({ verbose: false });
      const b = router.budgetView();
      if (o.json) {
        printJson(b);
        storage.close();
        return;
      }
      out(`per call: ${b.maxPerCallUsd == null ? "provider limits only" : `$${b.maxPerCallUsd}`}`);
      out(`total: ${b.maxTotalUsd == null ? "no cap" : `$${b.maxTotalUsd} per ${b.window}`}`);
      out(`spent this ${b.window === "all" ? "lifetime" : b.window}: $${b.spentUsd}${b.remainingUsd == null ? "" : `, left $${b.remainingUsd}`}`);
      storage.close();
    });
  budget
    .command("set")
    .description("Set global limits")
    .option("--max-per-call-usd <usd>", "global per-call ceiling", parseUsd)
    .option("--max-total-usd <usd>", "total spend cap per window", parseUsd)
    .addOption(new Option("--window <w>", "window for the total cap").choices(["day", "month", "all"]))
    .option("--clear", "remove all global limits")
    .option("--no-max-per-call", "remove the global per-call ceiling")
    .option("--no-max-total", "remove the total cap")
    .option("--json", "JSON output")
    .action((o: { maxPerCallUsd?: number; maxTotalUsd?: number; window?: "day" | "month" | "all"; clear?: boolean; maxPerCall?: boolean; maxTotal?: boolean; json?: boolean }) => {
      const cfg = loadConfig();
      const b = o.clear ? {} : { ...(cfg.budget ?? {}) };
      if (o.maxPerCallUsd !== undefined) b.maxPerCallUsd = o.maxPerCallUsd;
      if (o.maxTotalUsd !== undefined) b.maxTotalUsd = o.maxTotalUsd;
      if (o.window) b.window = o.window;
      if (o.maxPerCall === false) delete b.maxPerCallUsd;
      if (o.maxTotal === false) delete b.maxTotalUsd;
      cfg.budget = Object.keys(b).length ? b : undefined;
      saveConfig(cfg);
      if (o.json) return printJson(cfg.budget ?? {});
      out(`saved: ${JSON.stringify(cfg.budget ?? {})}`);
    });

  program
    .command("logs")
    .description("Recent calls (arguments are redacted)")
    .option("--limit <n>", "rows", (v) => parseInt(v, 10), 20)
    .option("--json", "JSON output (newest first)")
    .action((o: { limit: number; json?: boolean }) => {
      const { storage } = openRuntime({ verbose: false });
      if (o.json) {
        printJson(storage.recentCalls(o.limit));
        storage.close();
        return;
      }
      for (const r of storage.recentCalls(o.limit).reverse()) {
        out(
          `${r.ts} ${String(r.status).padEnd(7)} ${r.provider}/${r.tool}${r.cost_usd != null ? ` $${r.cost_usd}` : ""}${r.request_id ? ` [${r.request_id}${r.attempt ? `#${r.attempt}` : ""}]` : ""}${r.reason ? ` - ${r.reason}` : ""}`,
        );
      }
      storage.close();
    });

  // ---- serve
  program
    .command("serve")
    .description("Run the MCP gateway over stdio (Claude Code starts this)")
    .action(async () => {
      const { router, storage } = openRuntime();
      const server = createGatewayServer(router);
      const shutdown = async () => {
        await router.close();
        storage.close();
        process.exit(0);
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
      process.stdin.on("end", shutdown);
      await server.connect(new StdioServerTransport());
      logErr(`gateway ready: providers=${router.providerIds.join(",") || "(none)"}`);
    });

  try {
    await program.parseAsync(argv);
  } catch (e) {
    process.stderr.write(`error: ${redactString((e as Error).message)}\n`);
    process.exitCode = 1;
  }
}
