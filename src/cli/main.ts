import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Command, Option } from "commander";
import { createAdapter, getPreset, PRESETS } from "../adapters/index.js";
import {
  type ClaudeServerEntry,
  claudeJsonPath,
  installServer,
  readClaudeServers,
  SERVER_KEY,
  uninstallServer,
} from "../clients/claude-code.js";
import { importClaudeServers } from "../clients/import.js";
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
import { dataDir, ensureDir } from "../core/fsutil.js";
import { redact, redactString } from "../core/redact.js";
import type { Billing, ProviderConfig, SecretRef } from "../core/types.js";
import { createGatewayServer } from "../gateway/server.js";
import { logErr, openRuntime } from "./runtime.js";

const out = (s = ""): void => {
  process.stdout.write(s + "\n");
};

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

/** The command Claude Code should run to start this gateway. */
export function serveEntry(): ClaudeServerEntry {
  const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "index.js");
  return { type: "stdio", command: process.execPath, args: [cli, "serve"], env: {} };
}

function printProvider(p: ProviderConfig): void {
  const auth = p.authorization.allowPaid ? `paid allowed, max $${p.authorization.maxCostPerCallUsd}/call` : "paid blocked";
  const where = p.transport ? (p.transport.type === "stdio" ? `stdio ${p.transport.command}` : `${p.transport.type} ${p.transport.url}`) : (p.endpoint ?? "");
  out(
    `${p.enabled ? "●" : "○"} ${p.id.padEnd(18)} ${p.kind.padEnd(5)} billing=${(p.billing ?? "default").padEnd(7)} ${auth}; key=${describeSecretRef(p.auth)} ${redactString(where)}`,
  );
}

export async function main(argv: string[]): Promise<void> {
  const program = new Command();
  program.name("agent-switch").description("One MCP for Claude Code: search and call tools from every provider you configure.").version("0.1.0");

  // ---- init
  program
    .command("init")
    .description("Create ~/.agent-switch, add the mock provider and import Claude Code's MCP servers (first run)")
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
      out("Next: agent-switch provider list | agent-switch install claude");
    });

  // ---- provider
  const provider = program.command("provider").description("Manage providers");

  provider
    .command("presets")
    .description("List provider presets (endpoint, auth method, where to get a key)")
    .action(() => {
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
    .option("--key-stdin", "read the key from stdin and store it in ~/.agent-switch/secrets.json (0600)")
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
      out(`Paid calls are blocked until you run: agent-switch provider set ${id} --allow-paid --max-cost-usd <usd>`);
    });

  provider
    .command("list")
    .description("List configured providers")
    .option("--json", "JSON output")
    .action((o: { json?: boolean }) => {
      const cfg = loadConfig();
      if (o.json) return out(JSON.stringify(redact(cfg.providers), null, 2));
      if (!cfg.providers.length) return out("No providers. Run: agent-switch init");
      cfg.providers.forEach(printProvider);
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
    .action(async (id: string) => {
      const p = getProvider(loadConfig(), id);
      const adapter = createAdapter(p);
      if (!adapter.testConnection) return out(`${id}: no connection test available`);
      const r = await adapter.testConnection();
      await adapter.close?.();
      out(`${r.ok ? "OK  " : "FAIL"} ${id}: ${r.message}`);
      if (r.details) out(JSON.stringify(redact(r.details), null, 2));
      if (!r.ok) process.exitCode = 1;
    });

  provider
    .command("balance <id>")
    .description("Read the provider account balance (free read, needs a key)")
    .action(async (id: string) => {
      const p = getProvider(loadConfig(), id);
      const adapter = createAdapter(p);
      if (!adapter.getBalance) return out(`${id}: balance not supported by this provider`);
      try {
        const b = await adapter.getBalance();
        out(`${id}: $${b.value} (${b.source}${b.note ? `, ${b.note}` : ""})`);
      } finally {
        await adapter.close?.();
      }
    });

  // ---- import / install
  program
    .command("import")
    .argument("<client>", "claude")
    .description("Import Claude Code MCP servers as upstream providers")
    .option("--dry-run", "show what would be imported")
    .option("--project <dir>", "also import local/project-scope servers for this project")
    .action((client: string, o: { dryRun?: boolean; project?: string }) => {
      if (client !== "claude") throw new Error("Only 'claude' (Claude Code) is supported in v0.1");
      const cfg = loadConfig();
      const rep = importClaudeServers(cfg, readClaudeServers({ projectDir: o.project }), { dryRun: o.dryRun });
      if (!o.dryRun) saveConfig(cfg);
      for (const i of rep.imported) out(`${o.dryRun ? "would import" : "imported"} ${i.id} (${i.transport}, ${i.from})`);
      for (const s of rep.skipped) out(`skipped ${s.name}: ${s.reason}`);
      if (rep.imported.length) out("Billing of imported servers is unknown, so calls are blocked until you mark them: agent-switch provider set <id> --billing free");
    });

  program
    .command("install")
    .argument("<client>", "claude")
    .description(`Add the "${SERVER_KEY}" MCP server to Claude Code (user scope, ~/.claude.json). Backs up first.`)
    .option("--dry-run", "print the entry without writing")
    .action((client: string, o: { dryRun?: boolean }) => {
      if (client !== "claude") throw new Error("Only 'claude' (Claude Code) is supported in v0.1");
      ensureDir(dataDir());
      const entry = serveEntry();
      const r = installServer(entry, { backupDir: backupsDir(), dryRun: o.dryRun });
      if (o.dryRun) out(`Would write mcpServers["${SERVER_KEY}"] in ${r.file}:\n${JSON.stringify(entry, null, 2)}`);
      else if (!r.changed) out(`Already installed in ${r.file}.`);
      else out(`Installed "${SERVER_KEY}" in ${r.file}${r.backup ? ` (backup: ${r.backup})` : ""}. Restart Claude Code, then check with: claude mcp list`);
    });

  program
    .command("uninstall")
    .argument("<client>", "claude")
    .description(`Remove the "${SERVER_KEY}" MCP server from Claude Code. Backs up first.`)
    .option("--dry-run", "show without writing")
    .action((client: string, o: { dryRun?: boolean }) => {
      if (client !== "claude") throw new Error("Only 'claude' (Claude Code) is supported in v0.1");
      const r = uninstallServer({ backupDir: backupsDir(), dryRun: o.dryRun });
      out(!r.changed ? "Not installed." : o.dryRun ? `Would remove from ${r.file}` : `Removed from ${r.file}${r.backup ? ` (backup: ${r.backup})` : ""}`);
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
    .action(async (q: string[], o: { provider?: string; limit: number }) => {
      const { router, storage } = openRuntime({ verbose: false });
      const { hits, errors } = await router.search(q.join(" "), { limit: o.limit, provider: o.provider });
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
    .command("call <toolId>")
    .description("Call a tool through the same policy as the MCP gateway")
    .option("--args <json>", "JSON arguments", "{}")
    .action(async (id: string, o: { args: string }) => {
      const { router, storage } = openRuntime({ verbose: false });
      const res = await router.call(id, JSON.parse(o.args) as Record<string, unknown>);
      for (const c of res.content) out(typeof c.text === "string" ? c.text : JSON.stringify(c));
      if (res.costUsd) out(`[cost] ${JSON.stringify(res.costUsd)}`);
      if (!res.ok) process.exitCode = 1;
      await router.close();
      storage.close();
    });

  program
    .command("logs")
    .description("Recent calls (arguments are redacted)")
    .option("--limit <n>", "rows", (v) => parseInt(v, 10), 20)
    .action((o: { limit: number }) => {
      const { storage } = openRuntime({ verbose: false });
      for (const r of storage.recentCalls(o.limit).reverse()) {
        out(`${r.ts} ${String(r.status).padEnd(7)} ${r.provider}/${r.tool}${r.cost_usd != null ? ` $${r.cost_usd}` : ""}${r.reason ? ` - ${r.reason}` : ""}`);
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
