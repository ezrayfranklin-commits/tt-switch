import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installServer, readClaudeServers, uninstallServer } from "../../src/clients/claude-code.js";
import { stableNodePath } from "../../src/clients/node-path.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");
const FIXTURE = path.join(ROOT, "tests/fixtures/upstream-server.mjs");

let home: string;
let env: NodeJS.ProcessEnv;
const claudeFile = () => path.join(home, "claude", ".claude.json");

function cli(args: string[], input?: string) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env, input, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

beforeAll(() => {
  // Tests run against the built CLI so the shipped entry point is what gets tested.
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { cwd: ROOT, stdio: "inherit" });
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "as-cli-"));
  fs.mkdirSync(path.join(home, "claude"));
  env = {
    PATH: process.env.PATH,
    HOME: home,
    EVERY_FREE_API_HOME: path.join(home, ".every-free-api"),
    CLAUDE_CONFIG_DIR: path.join(home, "claude"),
  };
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const EXISTING = {
  numStartups: 42,
  projects: { "/tmp/p": { mcpServers: { localOne: { type: "stdio", command: "echo" } } } },
  mcpServers: {
    fixture: { type: "stdio", command: process.execPath, args: [FIXTURE], env: { FIXTURE_SECRET: "imported-secret-abc123" } },
    remote: { type: "http", url: "https://example.invalid/mcp", headers: { Authorization: "Bearer remote-secret-xyz789" } },
    wsOne: { type: "ws", url: "wss://example.invalid" },
  },
};

describe("Claude Code config writer", () => {
  it("installs with backup, keeps other keys and file mode, is idempotent, uninstalls", () => {
    process.env.CLAUDE_CONFIG_DIR = path.join(home, "claude");
    try {
      fs.writeFileSync(claudeFile(), JSON.stringify(EXISTING), { mode: 0o600 });
      const backupDir = path.join(home, "backups");
      const entry = { type: "stdio", command: "node", args: ["x.js", "serve"], env: {} };
      const r = installServer(entry, { backupDir });
      expect(r.changed).toBe(true);
      expect(fs.existsSync(r.backup!)).toBe(true);
      expect(JSON.parse(fs.readFileSync(r.backup!, "utf8"))).toEqual(EXISTING);
      const after = JSON.parse(fs.readFileSync(claudeFile(), "utf8"));
      expect(after.numStartups).toBe(42);
      expect(after.projects).toEqual(EXISTING.projects);
      expect(after.mcpServers.fixture).toEqual(EXISTING.mcpServers.fixture);
      expect(after.mcpServers["every-free-api"]).toEqual(entry);
      expect(fs.statSync(claudeFile()).mode & 0o777).toBe(0o600);
      expect(installServer(entry, { backupDir }).changed).toBe(false);
      expect(uninstallServer({ backupDir }).changed).toBe(true);
      expect(JSON.parse(fs.readFileSync(claudeFile(), "utf8")).mcpServers["every-free-api"]).toBeUndefined();
      expect(fs.readdirSync(backupDir).length).toBe(2);
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });

  it("creates the file if missing and refuses to touch invalid JSON", () => {
    const file = claudeFile();
    installServer({ command: "x" }, { file, backupDir: path.join(home, "b") });
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["every-free-api"]).toEqual({ command: "x" });
    fs.writeFileSync(file, "{ not json");
    expect(() => installServer({ command: "y" }, { file, backupDir: path.join(home, "b") })).toThrow(/Cannot parse/);
    expect(fs.readFileSync(file, "utf8")).toBe("{ not json");
  });

  it("reads user, local and project scopes", () => {
    const file = claudeFile();
    fs.writeFileSync(file, JSON.stringify(EXISTING));
    const scopes = readClaudeServers({ file, projectDir: "/tmp/p" }).map((s) => `${s.scope}:${s.name}`);
    expect(scopes).toEqual(["user:fixture", "user:remote", "user:wsOne", "local:localOne"]);
  });
});

describe("CLI (built dist, temp HOME)", () => {
  it("init imports Claude Code servers, secrets go to secrets.json (0600), not config.json", () => {
    fs.writeFileSync(claudeFile(), JSON.stringify(EXISTING));
    const r = cli(["init"]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Imported 2 MCP server/);
    expect(r.out).toMatch(/wsOne: transport "ws" not supported/);
    const dir = path.join(home, ".every-free-api");
    const config = fs.readFileSync(path.join(dir, "config.json"), "utf8");
    expect(config).not.toContain("imported-secret-abc123");
    expect(config).not.toContain("remote-secret-xyz789");
    expect(fs.readFileSync(path.join(dir, "secrets.json"), "utf8")).toContain("imported-secret-abc123");
    expect(fs.statSync(path.join(dir, "secrets.json")).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dir, "config.json")).mode & 0o777).toBe(0o600);
    const list = cli(["provider", "list", "--json"]).out;
    expect(list).not.toContain("secret");
    // Claude Code's own file is untouched by import.
    expect(JSON.parse(fs.readFileSync(claudeFile(), "utf8"))).toEqual(EXISTING);
    // Re-import updates in place instead of duplicating.
    cli(["import", "claude"]);
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
    expect(cfg.providers.map((p: { id: string }) => p.id).sort()).toEqual(["fixture", "mock", "remote"]);
  });

  it("install claude writes a working serve entry; uninstall removes it", () => {
    fs.writeFileSync(claudeFile(), JSON.stringify({ keep: true }));
    expect(cli(["install", "claude", "--dry-run"]).out).toMatch(/Would write/);
    expect(JSON.parse(fs.readFileSync(claudeFile(), "utf8")).mcpServers).toBeUndefined();
    const r = cli(["install", "claude"]);
    expect(r.out).toMatch(/Installed "every-free-api"/);
    const cfg = JSON.parse(fs.readFileSync(claudeFile(), "utf8"));
    expect(cfg.keep).toBe(true);
    expect(cfg.mcpServers["every-free-api"]).toMatchObject({ type: "stdio", command: stableNodePath(), args: [CLI, "serve"] });
    expect(cli(["install", "claude"]).out).toMatch(/Already installed/);
    expect(fs.readdirSync(path.join(home, ".every-free-api", "backups")).length).toBe(1);
    expect(cli(["uninstall", "claude"]).out).toMatch(/Removed/);
    expect(cli(["restore", "claude", "--list"]).out.trim().split("\n")).toHaveLength(2);
    const oldest = cli(["restore", "claude", "--list"]).out.trim().split("\n").pop()!;
    expect(cli(["restore", "claude", "--from", oldest]).out).toMatch(/Restored/);
    expect(JSON.parse(fs.readFileSync(claudeFile(), "utf8"))).toEqual({ keep: true });
  });

  it("provider add/set/test/remove with key from stdin; key never printed", () => {
    const key = "treg_fake_key_for_test_0001";
    const add = cli(["provider", "add", "treg", "--key-stdin"], key + "\n");
    expect(add.code).toBe(0);
    expect(add.out + add.err).not.toContain(key);
    expect(cli(["provider", "list"]).out).toMatch(/treg .* key=stored /);
    expect(cli(["provider", "set", "treg", "--allow-paid"]).err).toMatch(/needs --max-cost-usd/);
    expect(cli(["provider", "set", "treg", "--allow-paid", "--max-cost-usd", "0.02"]).out).toMatch(/paid allowed, max \$0.02\/call/);
    expect(cli(["provider", "set", "treg", "--no-allow-paid"]).out).toMatch(/paid blocked/);
    expect(cli(["provider", "add", "treg"]).err).toMatch(/already exists/);
    expect(cli(["provider", "remove", "treg"]).out).toMatch(/Removed/);
    expect(fs.readFileSync(path.join(home, ".every-free-api", "secrets.json"), "utf8")).not.toContain(key);
  });

  it("provider add mcp + test + call through policy", () => {
    expect(cli(["provider", "add", "mcp", "--id", "fx", "--command", process.execPath, "--arg", FIXTURE, "--env", "FIXTURE_SECRET=abcdef123"]).code).toBe(0);
    const t = cli(["provider", "test", "fx"]);
    expect(t.out).toMatch(/OK +fx: connected, 2 tools/);
    const blocked = cli(["call", "fx/add_numbers", "--args", '{"a":1,"b":2}']);
    expect(blocked.code).toBe(1);
    expect(blocked.out).toMatch(/billing for fx\/add_numbers is unknown/);
    cli(["provider", "set", "fx", "--billing", "free"]);
    expect(cli(["call", "fx/add_numbers", "--args", '{"a":1,"b":2}']).out.trim()).toBe("3");
    expect(cli(["call", "fx/env_check"]).out.trim()).toBe("FIXTURE_SECRET=set");
    const logs = cli(["logs"]).out;
    expect(logs).toMatch(/blocked fx\/add_numbers/);
    expect(logs).not.toContain("abcdef123");
  });

  it("serve speaks MCP over stdio with only redacted logs on stderr", async () => {
    cli(["init", "--no-import"]);
    const transport = new StdioClientTransport({ command: process.execPath, args: [CLI, "serve"], env: env as Record<string, string>, stderr: "pipe" });
    let stderr = "";
    transport.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
    const client = new Client({ name: "t", version: "0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(4);
    const r = (await client.callTool({ name: "call_tool", arguments: { tool_id: "mock/echo", arguments: { text: "via serve" } } })) as {
      content: Array<{ text: string }>;
    };
    expect(r.content[0].text).toBe("via serve");
    await client.close();
    expect(stderr).toMatch(/gateway ready: providers=mock/);
    expect(stderr).not.toMatch(/ExperimentalWarning/);
  });
});
