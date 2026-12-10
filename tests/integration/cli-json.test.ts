import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** The desktop app (apps/desktop) reads these --json outputs. Keep their shapes stable. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");

let home: string;
let env: NodeJS.ProcessEnv;

function json(args: string[], input?: string): any {
  const r = spawnSync(process.execPath, [CLI, ...args, "--json"], { env, encoding: "utf8", input });
  if (r.status !== 0) throw new Error(`${args.join(" ")} exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

function run(args: string[], input?: string) {
  return spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8", input });
}

/** Fake key; never a real one. */
const KEY = "treg_fake_0123456789abcdef7f2a";


beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "as-json-"));
  for (const d of ["claude", "codex", "pi-agent"]) fs.mkdirSync(path.join(home, d));
  env = {
    PATH: process.env.PATH,
    HOME: home,
    EVERY_FREE_API_HOME: path.join(home, ".every-free-api"),
    CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    CODEX_HOME: path.join(home, "codex"),
    PI_CODING_AGENT_DIR: path.join(home, "pi-agent"),
  };
  spawnSync(process.execPath, [CLI, "init", "--no-import"], { env });
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("CLI --json outputs used by the desktop app", () => {
  it("provider status, test and balance", () => {
    const [mock] = json(["provider", "status"]);
    expect(mock).toMatchObject({ id: "mock", kind: "mock", needsKey: false, keyRef: "none", canTest: true, canBalance: false });
    expect(json(["provider", "test", "mock"])).toMatchObject({ id: "mock", supported: true, ok: true });
    expect(json(["provider", "balance", "mock"])).toEqual({ id: "mock", supported: false });
    expect(json(["provider", "presets"]).map((p: { kind: string }) => p.kind)).toContain("treg");
  });

  it("clients, install and uninstall claude", () => {
    const before = json(["clients"]);
    expect(before.map((c: { id: string }) => c.id)).toEqual(["claude", "codex", "pi"]);
    expect(before[0]).toMatchObject({ label: "Claude Code", supported: true, installed: false, checkCommand: "claude mcp list" });
    expect(before[1]).toMatchObject({ label: "Codex", supported: true, installed: false, checkCommand: "codex mcp list", file: path.join(home, "codex", "config.toml") });
    expect(before[2]).toMatchObject({ label: "Pi", supported: true, installed: false, checkCommand: "pi mcp list", configDirExists: true });
    expect(json(["install", "claude"])).toMatchObject({ client: "claude", action: "install", changed: true });
    expect(json(["clients"])[0]).toMatchObject({ installed: true, entry: { type: "stdio" } });
    expect(json(["uninstall", "claude"])).toMatchObject({ action: "uninstall", changed: true });
    expect(json(["clients"])[0].installed).toBe(false);
  });

  it.each(["codex", "pi"])("install, uninstall and restore %s", (id) => {
    const i = ["codex", "pi"].indexOf(id) + 1;
    const r = json(["install", id]);
    expect(r).toMatchObject({ client: id, action: "install", dryRun: false, changed: true });
    expect(r.entry.args.at(-1)).toBe("serve");
    expect(json(["clients"])[i]).toMatchObject({ installed: true, error: null });
    expect(json(["install", id])).toMatchObject({ changed: false });
    const u = json(["uninstall", id]);
    expect(u).toMatchObject({ client: id, action: "uninstall", changed: true });
    expect(u.backup).toEqual(expect.any(String));
    expect(json(["clients"])[i]).toMatchObject({ installed: false, backups: 1 });
    const list = json(["restore", id, "--list"]);
    expect(list.backups).toEqual([u.backup]);
    const back = json(["restore", id]);
    expect(back).toMatchObject({ client: id, action: "restore", from: u.backup });
    expect(json(["clients"])[i].installed).toBe(true);
  });

  it("search, capabilities and route", () => {
    const s = json(["search", "weather"]);
    expect(s.hits[0]).toMatchObject({ id: "mock/weather.lookup", billing: "free" });
    const caps = json(["capabilities"]);
    expect(caps.map((c: { id: string }) => c.id)).toContain("web.search");
    const r = json(["route", "web.search"]);
    expect(r).toHaveProperty("candidates");
    expect(r).toHaveProperty("explanation");
    expect(r.statusLabels).toBeTypeOf("object");
  });

  it("strategy, budget and logs", () => {
    expect(json(["strategy"])).toMatchObject({ strategy: "free-first", isDefault: true });
    expect(json(["budget", "set", "--max-total-usd", "2", "--window", "month"])).toEqual({ maxTotalUsd: 2, window: "month" });
    expect(json(["budget", "set", "--no-max-total"])).toEqual({ window: "month" });
    expect(json(["budget"])).toMatchObject({ maxTotalUsd: null, window: "month", spentUsd: 0 });
    spawnSync(process.execPath, [CLI, "call", "mock/echo", "--args", '{"text":"hi"}'], { env });
    const logs = json(["logs"]);
    expect(logs[0]).toMatchObject({ provider: "mock", tool: "echo", status: "ok", code: null });
    // Blocked rows carry the policy code, so the app can offer the matching fix.
    run(["call", "mock/image.generate", "--args", '{"prompt":"x"}']);
    expect(json(["logs", "--limit", "1"])[0]).toMatchObject({ tool: "image.generate", status: "blocked", code: "paid_not_authorized" });
  });

  it("provider add/set/remove with keys from stdin and env (keys never printed)", () => {
    const added = json(["provider", "add", "treg", "--key-stdin", "--endpoint", "http://127.0.0.1:9"], KEY + "\n");
    expect(added.provider).toMatchObject({ id: "treg", kind: "treg", needsKey: true, hasKey: true, keySource: "store", keyHint: "••••7f2a", canBalance: true });
    const secrets = path.join(home, ".every-free-api", "secrets.json");
    expect(fs.statSync(secrets).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(secrets, "utf8"))["provider:treg:key"]).toBe(KEY);

    // A dead local endpoint: structured network_error, no outside traffic, no key in the output.
    const t = run(["provider", "test", "treg", "--json"]);
    const tr = JSON.parse(t.stdout);
    expect(tr).toMatchObject({ id: "treg", supported: true, ok: false, status: "network_error", keyChecked: false });

    const replaced = json(["provider", "set", "treg", "--key-stdin"], "treg_fake_other_key_99999abcd\n");
    expect(replaced.provider.keyHint).toBe("••••abcd");
    const viaEnv = json(["provider", "set", "treg", "--key-env", "MY_TREG_KEY", "--name", "Treg main"]);
    expect(viaEnv.provider).toMatchObject({ name: "Treg main", keySource: "env", keyEnvName: "MY_TREG_KEY", hasKey: false, keyHint: null });
    expect(JSON.parse(fs.readFileSync(secrets, "utf8"))).not.toHaveProperty("provider:treg:key");
    env.MY_TREG_KEY = KEY;
    expect(json(["provider", "set", "treg"]).provider).toMatchObject({ hasKey: true, keyHint: "••••7f2a" });
    expect(json(["provider", "set", "treg", "--clear-key"]).provider).toMatchObject({ keySource: "none", hasKey: false });

    const paid = json(["provider", "set", "treg", "--allow-paid", "--max-cost-usd", "0.05", "--billing", "paid", "--disable"]);
    expect(paid.provider).toMatchObject({ paidAllowed: true, maxCostPerCallUsd: 0.05, billing: "paid", enabled: false });
    expect(run(["provider", "set", "treg", "--key-stdin", "--clear-key"], KEY).stderr).toMatch(/only one of/);
    expect(run(["provider", "set", "treg", "--key-env", "1BAD"]).stderr).toMatch(/Invalid environment variable name/);
    expect(run(["provider", "set", "mock", "--key-stdin"], KEY).stderr).toMatch(/does not take an API key/);

    // Notes and website link (shown on the desktop card); "" clears them.
    expect(json(["provider", "set", "treg", "--notes", "公司账号", "--website", "https://treg.to/"]).provider).toMatchObject({ notes: "公司账号", website: "https://treg.to/" });
    expect(json(["provider", "set", "treg", "--notes", "", "--website", ""]).provider).toMatchObject({ notes: null, website: null });
    expect(run(["provider", "set", "treg", "--website", "file:///etc/passwd"]).stderr).toMatch(/http\(s\) URL/);
    expect(json(["provider", "add", "mock", "--id", "mock-n", "--notes", "测试", "--website", "https://example.com"]).provider).toMatchObject({ notes: "测试", website: "https://example.com" });
    json(["provider", "remove", "mock-n"]);

    for (const args of [["provider", "status", "--json"], ["config", "export"]]) expect(run(args).stdout).not.toContain(KEY);
    expect(json(["provider", "remove", "treg"])).toEqual({ id: "treg", removed: true, secretsDeleted: false });
    expect(json(["provider", "status"]).map((p: { id: string }) => p.id)).toEqual(["mock"]);
  });

  it("missing key hint points at provider set --key-stdin", () => {
    json(["provider", "add", "treg", "--key-env", "UNSET_TREG_VAR_X", "--endpoint", "http://127.0.0.1:9"]);
    const r = JSON.parse(run(["provider", "test", "treg", "--json"]).stdout);
    // The catalog search fails first on a dead endpoint; the no-key path is covered in tests/unit/treg.test.ts.
    expect(r.status).toBe("network_error");
    const b = run(["provider", "balance", "treg", "--json"]);
    expect(b.stdout + b.stderr).toContain("every-free-api provider set treg --key-stdin");
  });

  it("per-tool switches: provider tools, search, describe and call", () => {
    const before = json(["provider", "tools", "mock"]);
    expect(before).toMatchObject({ provider: "mock", source: "local-index", toolPolicy: { mode: "all", tools: [] }, error: null });
    expect(before.tools.find((t: { name: string }) => t.name === "echo")).toMatchObject({ id: "mock/echo", enabled: true, billing: "free" });

    const off = json(["provider", "set", "mock", "--disable-tool", "echo"]);
    expect(off.provider.toolPolicy).toEqual({ mode: "denylist", tools: ["echo"] });
    expect(json(["provider", "tools", "mock"]).tools.find((t: { name: string }) => t.name === "echo").enabled).toBe(false);
    expect(json(["search", "echo"]).hits.map((h: { id: string }) => h.id)).not.toContain("mock/echo");
    const all = json(["search", "echo", "--include-disabled"]).hits.find((h: { id: string }) => h.id === "mock/echo");
    expect(all).toMatchObject({ enabled: false });
    const d = json(["describe", "mock/echo"]);
    expect(d).toMatchObject({ id: "mock/echo", provider: "mock", billing: "free", enabled: false });
    expect(d.disabledReason).toContain("--enable-tool echo");
    const call = run(["call", "mock/echo", "--args", '{"text":"hi"}']);
    expect(call.status).not.toBe(0);
    expect(call.stdout + call.stderr).toMatch(/turned off by the user/);

    const allow = json(["provider", "set", "mock", "--tool-mode", "allowlist", "--enable-tool", "weather.lookup"]);
    expect(allow.provider.toolPolicy).toEqual({ mode: "allowlist", tools: ["weather.lookup"] });
    expect(json(["describe", "mock/weather.lookup"]).enabled).toBe(true);
    expect(json(["provider", "set", "mock", "--clear-tool-rules"]).provider.toolPolicy).toEqual({ mode: "all", tools: [] });
    expect(run(["provider", "set", "mock", "--tool-mode", "bogus"]).status).not.toBe(0);
  });

  it("init, import and logs summary", () => {
    expect(json(["init", "--no-import"])).toMatchObject({ created: false, addedMock: false, imported: [], skipped: [] });
    fs.writeFileSync(
      path.join(home, "claude", ".claude.json"),
      JSON.stringify({ mcpServers: { files: { command: "node", args: ["x.js"], env: { FILES_TOKEN: "abcdef123456" } }, other: { url: "https://example.invalid/mcp", type: "http" } } }),
    );
    const dry = json(["import", "claude", "--dry-run"]);
    expect(dry).toMatchObject({ client: "claude", dryRun: true });
    expect(dry.imported.map((i: { id: string }) => i.id).sort()).toEqual(["files", "other"]);
    expect(json(["provider", "status"]).map((p: { id: string }) => p.id)).toEqual(["mock"]);
    const rep = json(["import", "claude", "--only", "files", "--only", "nope", "--mark-free"]);
    expect(rep.imported).toEqual([{ id: "files", name: "files", from: "claude-code:user:files", transport: "stdio" }]);
    expect(rep.skipped).toContainEqual({ name: "nope", reason: expect.stringContaining("not found") });
    expect(json(["provider", "status"]).find((p: { id: string }) => p.id === "files")).toMatchObject({ billing: "free", kind: "mcp" });

    run(["call", "mock/echo", "--args", '{"text":"hi"}']);
    run(["call", "mock/echo", "--args", '{"text":"again"}']);
    const s = json(["logs", "summary"]);
    expect(s).toMatchObject({ window: "month", totalCalls: 2, okCalls: 2, freeCalls: 2, paidCalls: 0, totalCostUsd: 0 });
    expect(s.byProvider).toEqual([{ provider: "mock", calls: 2, costUsd: 0 }]);
    expect(s.byDay).toHaveLength(1);
    expect(json(["logs", "list", "--limit", "1"])).toHaveLength(1);
  });

  it("config export has no keys; import validates and backs up first", () => {
    json(["provider", "add", "treg", "--key-stdin"], KEY);
    const exported = run(["config", "export"]).stdout;
    expect(exported).not.toContain(KEY);
    const cfg = JSON.parse(exported);
    expect(cfg.providers.map((p: { id: string }) => p.id)).toEqual(["mock", "treg"]);
    expect(cfg.providers[1].auth).toEqual({ type: "store", key: "provider:treg:key" });

    const file = path.join(home, "cfg.json");
    cfg.providers[0].enabled = false;
    fs.writeFileSync(file, JSON.stringify(cfg));
    expect(json(["config", "import", file, "--dry-run"])).toMatchObject({ changed: true, dryRun: true, backup: null });
    const r = json(["config", "import", file]);
    expect(r).toMatchObject({ changed: true, dryRun: false, providersCount: 2, missingKeys: [] });
    expect(fs.existsSync(r.backup)).toBe(true);
    expect(JSON.parse(fs.readFileSync(r.backup, "utf8")).providers[0].enabled).toBe(true);
    expect(json(["provider", "status"])[0].enabled).toBe(false);
    expect(json(["config", "import", file])).toMatchObject({ changed: false, backup: null });

    fs.writeFileSync(file, JSON.stringify({ version: 2, providers: [{ id: "Bad Id" }] }));
    const bad = run(["config", "import", file, "--json"]);
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toMatch(/version must be 1/);
    expect(json(["provider", "status"])).toHaveLength(2);
  });
});

/** A local capability served by Mock's free weather tool, so two Mock providers compete for it offline. */
function addLookupCapability() {
  const dir = path.join(env.EVERY_FREE_API_HOME!, "registry", "capabilities");
  fs.mkdirSync(dir, { recursive: true });
  const both = (tool: string) => ({ tool, verification: "contract", evidence: "test" });
  fs.writeFileSync(
    path.join(dir, "test.lookup.json"),
    JSON.stringify({
      id: "test.lookup",
      version: 1,
      title: "Test lookup",
      description: "Mock weather, for route-order tests.",
      keywords: ["test"],
      sideEffect: false,
      safeRetry: true,
      cacheable: false,
      input: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      output: { type: "object", properties: { text: { type: "string" } } },
      implementations: [
        { id: "weather", upstream: "mock weather.lookup", params: { city: "city" }, output: { text: "text" }, providers: { mock: both("weather.lookup"), o11: both("x") } },
      ],
    }),
  );
}

describe("Settings page: route order, export and import (design 0001 phase 4)", () => {
  it("route order follows the provider order set on the settings page", () => {
    json(["provider", "add", "mock", "--id", "mock-b", "--name", "Mock B"]);
    addLookupCapability();
    const order = () => json(["route", "test.lookup"]).order.map((t: string) => t.split("/")[0]);

    // The settings page saves the order with `strategy manual --order …` and maxAttempts with --max-attempts.
    expect(json(["strategy", "manual", "--order", "mock-b,mock", "--max-attempts", "2"])).toMatchObject({
      strategy: "manual",
      providerOrder: ["mock-b", "mock"],
      maxAttempts: 2,
    });
    expect(order()).toEqual(["mock-b", "mock"]);
    expect(json(["call", "test.lookup", "--args", '{"city":"Hangzhou"}'])).toMatchObject({ ok: true });
    expect(json(["logs", "--limit", "1"])[0]).toMatchObject({ provider: "mock-b", tool: "weather.lookup", status: "ok" });

    json(["strategy", "--order", "mock,mock-b"]);
    expect(order()).toEqual(["mock", "mock-b"]);
    // free-first uses the same order to break ties between equally free tools.
    json(["strategy", "free-first", "--order", "mock-b,mock"]);
    expect(order()).toEqual(["mock-b", "mock"]);
    // Clearing the order falls back to the config order.
    expect(json(["strategy", "--order", ""]).providerOrder).toEqual([]);
    expect(order()).toEqual(["mock", "mock-b"]);
    expect(run(["strategy", "--order", "nope", "--json"]).status).not.toBe(0);
    expect(run(["strategy", "--max-attempts", "11", "--json"]).status).not.toBe(0);
  });

  it("an MCP provider's key header: masked hints in status, merged edits keep the other saved headers", () => {
    const key = "mcp_fake_key_0000aaaa1234";
    const added = json(["provider", "add", "mcp", "--id", "web", "--name", "Web", "--url", "http://127.0.0.1:9/mcp", "--secrets-stdin"], JSON.stringify({ headers: { Authorization: `Bearer ${key}`, "X-Team": "team_fake_value_42" } }));
    expect(added.provider.upstreamHints).toEqual({
      env: [],
      headers: [
        { name: "Authorization", hint: "••••1234" },
        { name: "X-Team", hint: "••••e_42" },
      ],
    });
    const home = env.EVERY_FREE_API_HOME!;
    expect(fs.readFileSync(path.join(home, "config.json"), "utf8")).not.toContain(key);
    expect(fs.statSync(path.join(home, "secrets.json")).mode & 0o777).toBe(0o600);
    expect(json(["provider", "status"]).find((p: { id: string }) => p.id === "mock").upstreamHints).toBeNull();

    // Switch the key to X-API-Key (raw key, no Bearer); X-Team stays.
    const key2 = "mcp_fake_key_1111bbbb5678";
    const set = json(["provider", "set", "web", "--secrets-stdin", "--secrets-merge"], JSON.stringify({ headers: { Authorization: null, "X-API-Key": key2 } }));
    expect(set.provider.upstreamHints.headers).toEqual([
      { name: "X-Team", hint: "••••e_42" },
      { name: "X-API-Key", hint: "••••5678" },
    ]);
    const secrets = JSON.parse(fs.readFileSync(path.join(home, "secrets.json"), "utf8"));
    expect(secrets["upstream:web"]).toEqual({ env: {}, headers: { "X-Team": "team_fake_value_42", "X-API-Key": key2 } });
    expect(JSON.stringify(set)).not.toContain(key2);

    // Removing the last names drops the bundle.
    const cleared = json(["provider", "set", "web", "--secrets-stdin", "--secrets-merge"], JSON.stringify({ headers: { "X-Team": null, "X-API-Key": null } }));
    expect(cleared.provider.upstreamHints).toBeNull();
    expect(run(["provider", "set", "web", "--secrets-merge"]).stderr).toMatch(/needs --secrets-stdin/);
    expect(run(["provider", "add", "mcp", "--id", "bad", "--url", "http://127.0.0.1:9/mcp", "--secrets-stdin"], '{"headers":{"A":null}}').stderr).toMatch(/must map names to strings/);
  });

  it("exported config has no fake key, from the key store or from MCP secrets", () => {
    json(["provider", "add", "treg", "--key-stdin"], KEY);
    const header = "mcp_fake_header_9f8e7d6c5b4a";
    json(["provider", "add", "mcp", "--id", "web", "--url", "http://127.0.0.1:9/mcp", "--secrets-stdin"], JSON.stringify({ env: {}, headers: { Authorization: `Bearer ${header}` } }));
    const exported = run(["config", "export", "--json"]);
    expect(exported.status).toBe(0);
    const text = exported.stdout;
    expect(JSON.parse(text).providers.map((p: { id: string }) => p.id)).toEqual(["mock", "treg", "web"]);
    for (const secret of [KEY, header, "fake_0123456789", "9f8e7d6c5b4a"]) expect(text).not.toContain(secret);
  });

  it("import backs up the current config under backups/ first, keeps 10, and previews the change", () => {
    json(["provider", "add", "mock", "--id", "mock-b"]);
    const cfg = JSON.parse(run(["config", "export"]).stdout);
    cfg.providers = cfg.providers.filter((p: { id: string }) => p.id !== "mock-b");
    cfg.providers.push({ ...cfg.providers[0], id: "mock-c", name: "Mock C" });
    cfg.providers[0].enabled = false;
    cfg.routing = { strategy: "manual", providerOrder: ["mock-c", "mock"] };
    const text = JSON.stringify(cfg);

    const preview = json(["config", "import", "--stdin", "--dry-run"], text);
    expect(preview).toMatchObject({ changed: true, dryRun: true, backup: null });
    expect(preview.diff).toEqual({ providersAdded: ["mock-c"], providersRemoved: ["mock-b"], providersChanged: ["mock"], routingChanged: true, budgetChanged: false });
    const backups = path.join(env.EVERY_FREE_API_HOME!, "backups");
    const count = () => (fs.existsSync(backups) ? fs.readdirSync(backups).filter((f) => f.startsWith("config.json")).length : 0);
    expect(count()).toBe(0);

    const r = json(["config", "import", "--stdin"], text);
    expect(path.dirname(r.backup)).toBe(backups);
    expect(count()).toBe(1);
    expect(JSON.parse(fs.readFileSync(r.backup, "utf8")).providers.map((p: { id: string }) => p.id)).toEqual(["mock", "mock-b"]);
    expect(fs.statSync(r.backup).mode & 0o777).toBe(0o600);
    expect(json(["strategy"])).toMatchObject({ strategy: "manual", providerOrder: ["mock-c", "mock"] });

    // Each real change adds a backup; only the newest 10 are kept.
    for (let i = 0; i < 11; i++) {
      cfg.providers[0].name = `Mock ${i}`;
      json(["config", "import", "--stdin"], JSON.stringify(cfg));
    }
    expect(count()).toBe(10);
  });
});

