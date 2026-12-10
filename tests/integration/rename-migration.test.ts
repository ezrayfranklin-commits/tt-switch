/**
 * Moving from the old name (Agent Switch, until 2026-12-10) to Every Free API:
 *  - ~/.agent-switch is copied to ~/.every-free-api on first run (old folder left as it is),
 *  - AGENT_SWITCH_HOME still works, with a deprecation notice,
 *  - install replaces an old "agent-switch" client entry (with a backup), uninstall removes it.
 * Offline. Everything lives in a temp HOME; the real ~/.agent-switch, ~/.claude.json, ~/.codex and ~/.pi
 * are never read or written.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@decimalturn/toml-patch";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installServer, uninstallServer } from "../../src/clients/claude-code.js";
import { installCodexServer, uninstallCodexServer } from "../../src/clients/codex.js";
import { isOwnEntry } from "../../src/clients/common.js";
import { installPiServer, uninstallPiServer } from "../../src/clients/pi.js";
import { dbPath } from "../../src/core/config.js";
import { dataDir, prepareDataDir } from "../../src/core/fsutil.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");

let home: string;
let env: NodeJS.ProcessEnv;
const oldDir = () => path.join(home, ".agent-switch");
const newDir = () => path.join(home, ".every-free-api");
const claudeFile = () => path.join(home, "claude", ".claude.json");
const codexFile = () => path.join(home, "codex", "config.toml");
const piFile = () => path.join(home, "pi-agent", "mcp.json");
const serve = { command: "/usr/bin/node", args: ["/opt/efa/cli.js", "serve"], env: {} };
const OLD_ENTRY = { command: "/usr/bin/node", args: ["/opt/as/cli.js", "serve"] };

function cli(args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** An old data folder like Agent Switch left it. */
function seedOldDir(): void {
  fs.mkdirSync(path.join(oldDir(), "bin"), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(oldDir(), "backups"));
  fs.writeFileSync(
    path.join(oldDir(), "config.json"),
    JSON.stringify({ version: 1, providers: [{ id: "mock", kind: "mock", name: "Mock", enabled: true, authorization: { allowPaid: false } }] }),
  );
  fs.writeFileSync(path.join(oldDir(), "secrets.json"), "{}", { mode: 0o600 });
  fs.writeFileSync(path.join(oldDir(), "agent-switch.db"), "db");
  fs.writeFileSync(path.join(oldDir(), "agent-switch.db-wal"), "wal");
  fs.writeFileSync(path.join(oldDir(), "backups", "claude.json.1.bak"), "{}");
  fs.writeFileSync(path.join(oldDir(), "bin", "agent-switch"), "old binary");
}

/** Snapshot of a folder: relative path -> content, to prove the old folder is never changed. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isFile()) out[f] = fs.readFileSync(p, "utf8");
  }
  return out;
}

beforeAll(() => {
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { cwd: ROOT, stdio: "inherit" });
});

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "efa-mig-")));
  for (const d of ["claude", "codex", "pi-agent"]) fs.mkdirSync(path.join(home, d));
  env = {
    PATH: process.env.PATH,
    HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    CODEX_HOME: path.join(home, "codex"),
    PI_CODING_AGENT_DIR: path.join(home, "pi-agent"),
  };
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("data folder", () => {
  it("dataDir: EVERY_FREE_API_HOME, then the old AGENT_SWITCH_HOME, then ~/.every-free-api", () => {
    expect(dataDir({}, "/h")).toBe("/h/.every-free-api");
    expect(dataDir({ AGENT_SWITCH_HOME: "/old" }, "/h")).toBe("/old");
    expect(dataDir({ EVERY_FREE_API_HOME: "/new", AGENT_SWITCH_HOME: "/old" }, "/h")).toBe("/new");
  });

  it("copies ~/.agent-switch once, renames the log database, skips bin/, leaves the old folder unchanged", () => {
    seedOldDir();
    const before = snapshot(oldDir());
    const notices = prepareDataDir({}, home);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/Agent Switch is now Every Free API: copied .*\.agent-switch to .*\.every-free-api/);
    expect(snapshot(oldDir())).toEqual(before);
    const copied = snapshot(newDir());
    expect(Object.keys(copied).sort()).toEqual(["backups/claude.json.1.bak", "config.json", "every-free-api.db", "every-free-api.db-wal", "secrets.json"]);
    expect(copied["every-free-api.db"]).toBe("db");
    expect(fs.statSync(newDir()).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(newDir(), "secrets.json")).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(home).filter((f) => f.includes("migrating"))).toEqual([]);
    // Second run: the new folder exists, nothing happens.
    fs.writeFileSync(path.join(oldDir(), "config.json"), "changed later");
    expect(prepareDataDir({}, home)).toEqual([]);
    expect(fs.readFileSync(path.join(newDir(), "config.json"), "utf8")).not.toBe("changed later");
  });

  it("does nothing when there is no old folder, the new one exists, or a data folder is set", () => {
    expect(prepareDataDir({}, home)).toEqual([]);
    expect(fs.existsSync(newDir())).toBe(false);
    seedOldDir();
    expect(prepareDataDir({ EVERY_FREE_API_HOME: path.join(home, "x") }, home)).toEqual([]);
    expect(fs.existsSync(newDir())).toBe(false);
    fs.mkdirSync(newDir());
    expect(prepareDataDir({}, home)).toEqual([]);
    expect(fs.readdirSync(newDir())).toEqual([]);
  });

  it("AGENT_SWITCH_HOME still works with a deprecation notice; ignored when EVERY_FREE_API_HOME is set", () => {
    expect(prepareDataDir({ AGENT_SWITCH_HOME: "/old" }, home)).toEqual([expect.stringMatching(/AGENT_SWITCH_HOME is deprecated; use EVERY_FREE_API_HOME/)]);
    expect(prepareDataDir({ AGENT_SWITCH_HOME: "/old", EVERY_FREE_API_HOME: "/new" }, home)).toEqual([
      expect.stringMatching(/AGENT_SWITCH_HOME is ignored because EVERY_FREE_API_HOME is set/),
    ]);
  });

  it("a folder set by env that only has the old log database keeps using it", () => {
    const dir = path.join(home, "custom");
    fs.mkdirSync(dir);
    const saved = process.env.EVERY_FREE_API_HOME;
    process.env.EVERY_FREE_API_HOME = dir;
    try {
      expect(dbPath()).toBe(path.join(dir, "every-free-api.db"));
      fs.writeFileSync(path.join(dir, "agent-switch.db"), "");
      expect(dbPath()).toBe(path.join(dir, "agent-switch.db"));
      fs.writeFileSync(path.join(dir, "every-free-api.db"), "");
      expect(dbPath()).toBe(path.join(dir, "every-free-api.db"));
    } finally {
      if (saved === undefined) delete process.env.EVERY_FREE_API_HOME;
      else process.env.EVERY_FREE_API_HOME = saved;
    }
  });
});

describe("CLI (built dist, temp HOME)", () => {
  it("first run copies the old folder and prints one notice on stderr; later runs are quiet", () => {
    seedOldDir();
    const r = cli(["provider", "list"]);
    expect(r.code).toBe(0);
    expect(r.err).toMatch(/^\[every-free-api\] Agent Switch is now Every Free API: copied /);
    expect(r.err.trim().split("\n")).toHaveLength(1);
    expect(r.out).toMatch(/mock/);
    expect(fs.existsSync(path.join(newDir(), "config.json"))).toBe(true);
    expect(fs.existsSync(path.join(oldDir(), "config.json"))).toBe(true);
    const again = cli(["provider", "list"]);
    expect(again.err).toBe("");
  });

  it("AGENT_SWITCH_HOME: used with a deprecation notice, and install writes it under the new name", () => {
    const dir = path.join(home, "olddata");
    env.AGENT_SWITCH_HOME = dir;
    const r = cli(["init", "--no-import"]);
    expect(r.code).toBe(0);
    expect(r.err).toMatch(/AGENT_SWITCH_HOME is deprecated; use EVERY_FREE_API_HOME/);
    expect(fs.existsSync(path.join(dir, "config.json"))).toBe(true);
    expect(fs.existsSync(newDir())).toBe(false);
    expect(cli(["install", "pi"]).code).toBe(0);
    expect(JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers["every-free-api"].env).toEqual({ EVERY_FREE_API_HOME: dir });
  });

  it("install replaces old entries in all three clients (with backups); clients --json reports them first", () => {
    env.EVERY_FREE_API_HOME = newDir();
    fs.writeFileSync(claudeFile(), JSON.stringify({ keep: 1, mcpServers: { other: { command: "x" }, "agent-switch": { type: "stdio", ...OLD_ENTRY } } }));
    const toml = `model = "m"\n\n[mcp_servers.agent-switch]\ncommand = "/usr/bin/node"\nargs = ["/opt/as/cli.js", "serve"]\ntool_timeout_sec = 99\n`;
    fs.writeFileSync(codexFile(), toml);
    fs.writeFileSync(piFile(), JSON.stringify({ mcpServers: { "agent-switch": { ...OLD_ENTRY, exposure: "direct" } } }, null, 2));
    expect(cli(["init", "--no-import"]).code).toBe(0);
    const before = JSON.parse(cli(["clients", "--json"]).out);
    expect(before.map((c: { legacy: string[] }) => c.legacy)).toEqual([["agent-switch"], ["agent-switch"], ["agent-switch"]]);
    expect(cli(["clients"]).out).toMatch(/old entry "agent-switch" found, run: every-free-api install claude/);

    for (const c of ["claude", "codex", "pi"]) {
      const r = cli(["install", c]);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/Installed "every-free-api" .*\(replaced the old "agent-switch" entry\) \(backup: /);
    }
    const claude = JSON.parse(fs.readFileSync(claudeFile(), "utf8"));
    expect(Object.keys(claude.mcpServers)).toEqual(["other", "every-free-api"]);
    expect(claude.keep).toBe(1);
    const codex = parse(fs.readFileSync(codexFile(), "utf8")) as { model: string; mcp_servers: Record<string, Record<string, unknown>> };
    expect(Object.keys(codex.mcp_servers)).toEqual(["every-free-api"]);
    expect(codex.mcp_servers["every-free-api"]).toMatchObject({ args: [CLI, "serve"], tool_timeout_sec: 99 });
    expect(codex.model).toBe("m");
    const pi = JSON.parse(fs.readFileSync(piFile(), "utf8"));
    expect(Object.keys(pi.mcpServers)).toEqual(["every-free-api"]);
    expect(pi.mcpServers["every-free-api"]).toMatchObject({ args: [CLI, "serve"], exposure: "direct" });
    // The backups hold the old entries.
    const backups = fs.readdirSync(path.join(newDir(), "backups"));
    expect(backups).toHaveLength(3);
    const codexBackup = backups.find((b) => b.startsWith("codex-"))!;
    expect(fs.readFileSync(path.join(newDir(), "backups", codexBackup), "utf8")).toBe(toml);
    expect(JSON.parse(cli(["clients", "--json"]).out).map((c: { installed: boolean; legacy: string[] }) => [c.installed, c.legacy])).toEqual([
      [true, []],
      [true, []],
      [true, []],
    ]);
  });

  it("uninstall removes an old entry when it is the only one", () => {
    env.EVERY_FREE_API_HOME = newDir();
    fs.writeFileSync(claudeFile(), JSON.stringify({ mcpServers: { "agent-switch": OLD_ENTRY } }));
    fs.writeFileSync(codexFile(), `[mcp_servers.agent-switch]\ncommand = "/usr/bin/node"\nargs = ["serve"]\n`);
    fs.writeFileSync(piFile(), JSON.stringify({ mcpServers: { keep: { command: "y" }, "agent-switch": OLD_ENTRY } }));
    for (const c of ["claude", "codex", "pi"]) {
      expect(cli(["uninstall", c, "--dry-run"]).out).toMatch(/Would remove from .*\(including the old "agent-switch" entry\)/);
      const r = cli(["uninstall", c]);
      expect(r.out).toMatch(/Removed from .*\(backup: /);
      expect(cli(["uninstall", c]).out).toMatch(/Not installed/);
    }
    expect(JSON.parse(fs.readFileSync(claudeFile(), "utf8")).mcpServers).toEqual({});
    expect((parse(fs.readFileSync(codexFile(), "utf8")) as { mcp_servers?: object }).mcp_servers ?? {}).toEqual({});
    expect(JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers).toEqual({ keep: { command: "y" } });
  });
});

describe("config writers with both names present", () => {
  it("install keeps the new entry, drops the old one; uninstall drops both", () => {
    const backupDir = path.join(home, "b");
    const both = { "agent-switch": OLD_ENTRY, "every-free-api": { command: "/usr/bin/node", args: ["/x", "serve"] } };
    fs.writeFileSync(claudeFile(), JSON.stringify({ mcpServers: both }));
    fs.writeFileSync(piFile(), JSON.stringify({ mcpServers: both }));
    fs.writeFileSync(
      codexFile(),
      `[mcp_servers.agent-switch]\ncommand = "/usr/bin/node"\nargs = ["/opt/as/cli.js", "serve"]\n\n[mcp_servers.every-free-api]\ncommand = "/usr/bin/node"\nargs = ["/x", "serve"]\n`,
    );
    const readAll = () => [
      Object.keys(JSON.parse(fs.readFileSync(claudeFile(), "utf8")).mcpServers),
      Object.keys((parse(fs.readFileSync(codexFile(), "utf8")) as { mcp_servers: object }).mcp_servers ?? {}),
      Object.keys(JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers),
    ];
    expect(installServer({ type: "stdio", ...serve }, { file: claudeFile(), backupDir }).removedLegacy).toEqual(["agent-switch"]);
    expect(installCodexServer(serve, { file: codexFile(), backupDir }).removedLegacy).toEqual(["agent-switch"]);
    expect(installPiServer(serve, { file: piFile(), backupDir }).removedLegacy).toEqual(["agent-switch"]);
    expect(readAll()).toEqual([["every-free-api"], ["every-free-api"], ["every-free-api"]]);
    expect(parse(fs.readFileSync(codexFile(), "utf8")).mcp_servers["every-free-api"].args).toEqual(serve.args);

    fs.writeFileSync(claudeFile(), JSON.stringify({ mcpServers: both }));
    fs.writeFileSync(piFile(), JSON.stringify({ mcpServers: both }));
    installCodexServer(serve, { file: codexFile(), backupDir });
    fs.appendFileSync(codexFile(), `\n[mcp_servers.agent-switch]\ncommand = "x"\n`);
    expect(uninstallServer({ file: claudeFile(), backupDir }).changed).toBe(true);
    expect(uninstallCodexServer({ file: codexFile(), backupDir }).removedLegacy).toEqual(["agent-switch"]);
    expect(uninstallPiServer({ file: piFile(), backupDir }).changed).toBe(true);
    expect(readAll()).toEqual([[], [], []]);
  });

  it("import never imports this gateway, under either name", () => {
    expect(isOwnEntry("agent-switch", { command: "x" })).toBe(true);
    expect(isOwnEntry("every-free-api", { command: "x" })).toBe(true);
    expect(isOwnEntry("mine", { command: "/Users/me/.agent-switch/bin/agent-switch", args: ["serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "efapi", args: ["serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "node", args: ["/x/every-free-api/dist/cli/index.js", "serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "node", args: ["server.js"] })).toBe(false);
  });
});
