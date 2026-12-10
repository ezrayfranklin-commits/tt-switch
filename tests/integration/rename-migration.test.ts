/**
 * Moving from earlier names to TT Switch (ADR 0006). Every Free API (until the rename to TT Switch) and, before
 * that, Agent Switch (until 2026-12-10, ADR 0005):
 *  - ~/.every-free-api (else ~/.agent-switch) is copied to ~/.tt-switch on first run (old folder left as it is),
 *  - EVERY_FREE_API_HOME / AGENT_SWITCH_HOME and the other old-name variables still work, with a deprecation notice,
 *  - install replaces an old "every-free-api" or "agent-switch" client entry (with a backup), uninstall removes it.
 * Offline. Everything lives in a temp HOME; the real ~/.tt-switch, ~/.every-free-api, ~/.agent-switch,
 * ~/.claude.json, ~/.codex and ~/.pi are never read or written.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@decimalturn/toml-patch";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installServer, uninstallServer } from "../../src/clients/claude-code.js";
import { installCodexServer, uninstallCodexServer } from "../../src/clients/codex.js";
import { isOwnEntry } from "../../src/clients/common.js";
import { installPiServer, uninstallPiServer } from "../../src/clients/pi.js";
import { dbPath } from "../../src/core/config.js";
import { dataDir, envSetting, prepareDataDir } from "../../src/core/fsutil.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");

/** The two earlier names, newest first. */
const OLD = [
  { name: "Every Free API", id: "every-free-api", env: "EVERY_FREE_API_HOME" },
  { name: "Agent Switch", id: "agent-switch", env: "AGENT_SWITCH_HOME" },
] as const;

let home: string;
let env: NodeJS.ProcessEnv;
const oldDir = (id: string) => path.join(home, `.${id}`);
const newDir = () => path.join(home, ".tt-switch");
const claudeFile = () => path.join(home, "claude", ".claude.json");
const codexFile = () => path.join(home, "codex", "config.toml");
const piFile = () => path.join(home, "pi-agent", "mcp.json");
const serve = { command: "/usr/bin/node", args: ["/opt/tts/cli.js", "serve"], env: {} };
const OLD_ENTRY = { command: "/usr/bin/node", args: ["/opt/old/cli.js", "serve"] };

function cli(args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** An old data folder like the old version left it (config, secrets, log database, backups, binary copy). */
function seedOldDir(id: string, providerId = "mock"): void {
  const dir = oldDir(id);
  fs.mkdirSync(path.join(dir, "bin"), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dir, "backups"));
  fs.writeFileSync(
    path.join(dir, "config.json"),
    JSON.stringify({ version: 1, providers: [{ id: providerId, kind: "mock", name: "Mock", enabled: true, authorization: { allowPaid: false } }] }),
  );
  fs.writeFileSync(path.join(dir, "secrets.json"), JSON.stringify({ [providerId]: { key: "not-a-real-key" } }), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, `${id}.db`), "db");
  fs.writeFileSync(path.join(dir, `${id}.db-wal`), "wal");
  fs.writeFileSync(path.join(dir, "backups", "claude.json.1.bak"), "{}");
  fs.writeFileSync(path.join(dir, "bin", id), "old binary");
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

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tts-mig-")));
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
  it("dataDir: TT_SWITCH_HOME, then EVERY_FREE_API_HOME, then AGENT_SWITCH_HOME, then ~/.tt-switch", () => {
    expect(dataDir({}, "/h")).toBe("/h/.tt-switch");
    expect(dataDir({ AGENT_SWITCH_HOME: "/older" }, "/h")).toBe("/older");
    expect(dataDir({ EVERY_FREE_API_HOME: "/old", AGENT_SWITCH_HOME: "/older" }, "/h")).toBe("/old");
    expect(dataDir({ TT_SWITCH_HOME: "/new", EVERY_FREE_API_HOME: "/old", AGENT_SWITCH_HOME: "/older" }, "/h")).toBe("/new");
  });

  it("envSetting reads TT_SWITCH_*, then EVERY_FREE_API_*, then AGENT_SWITCH_*", () => {
    expect(envSetting("REAL_TESTS", {})).toBeUndefined();
    expect(envSetting("REAL_TESTS", { AGENT_SWITCH_REAL_TESTS: "1" })).toBe("1");
    expect(envSetting("REAL_TESTS", { EVERY_FREE_API_REAL_TESTS: "2", AGENT_SWITCH_REAL_TESTS: "1" })).toBe("2");
    expect(envSetting("REAL_TESTS", { TT_SWITCH_REAL_TESTS: "3", EVERY_FREE_API_REAL_TESTS: "2" })).toBe("3");
    expect(envSetting("CLI", { TT_SWITCH_CLI: "", EVERY_FREE_API_CLI: "/x" })).toBe("/x");
  });

  for (const o of OLD) {
    it(`copies ~/.${o.id} once (secrets too), renames the log database, skips bin/, leaves the old folder unchanged`, () => {
      seedOldDir(o.id);
      const before = snapshot(oldDir(o.id));
      const notices = prepareDataDir({}, home);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatch(new RegExp(`^${o.name} is now TT Switch: copied .*\\.${o.id} to .*\\.tt-switch`));
      expect(snapshot(oldDir(o.id))).toEqual(before);
      const copied = snapshot(newDir());
      expect(Object.keys(copied).sort()).toEqual(["backups/claude.json.1.bak", "config.json", "secrets.json", "tt-switch.db", "tt-switch.db-wal"]);
      expect(copied["tt-switch.db"]).toBe("db");
      expect(copied["secrets.json"]).toBe(before["secrets.json"]);
      expect(fs.statSync(newDir()).mode & 0o777).toBe(0o700);
      expect(fs.statSync(path.join(newDir(), "secrets.json")).mode & 0o777).toBe(0o600);
      expect(fs.readdirSync(home).filter((f) => f.includes("migrating"))).toEqual([]);
      // Second run: the new folder exists, nothing happens.
      fs.writeFileSync(path.join(oldDir(o.id), "config.json"), "changed later");
      expect(prepareDataDir({}, home)).toEqual([]);
      expect(fs.readFileSync(path.join(newDir(), "config.json"), "utf8")).not.toBe("changed later");
    });
  }

  it("with both old folders, copies the newer ~/.every-free-api and leaves ~/.agent-switch alone", () => {
    seedOldDir("agent-switch", "from-agent-switch");
    seedOldDir("every-free-api", "from-every-free-api");
    const older = snapshot(oldDir("agent-switch"));
    expect(prepareDataDir({}, home)[0]).toMatch(/^Every Free API is now TT Switch/);
    expect(JSON.parse(fs.readFileSync(path.join(newDir(), "config.json"), "utf8")).providers[0].id).toBe("from-every-free-api");
    expect(snapshot(oldDir("agent-switch"))).toEqual(older);
  });

  it("an Every Free API folder that still has agent-switch.db from its own migration: the newer database wins", () => {
    seedOldDir("every-free-api");
    fs.writeFileSync(path.join(oldDir("every-free-api"), "agent-switch.db"), "older db");
    prepareDataDir({}, home);
    expect(fs.readFileSync(path.join(newDir(), "tt-switch.db"), "utf8")).toBe("db");
    expect(fs.readFileSync(path.join(newDir(), "agent-switch.db"), "utf8")).toBe("older db");
  });

  it("does nothing when there is no old folder, the new one exists, or a data folder is set", () => {
    expect(prepareDataDir({}, home)).toEqual([]);
    expect(fs.existsSync(newDir())).toBe(false);
    seedOldDir("every-free-api");
    expect(prepareDataDir({ TT_SWITCH_HOME: path.join(home, "x") }, home)).toEqual([]);
    expect(fs.existsSync(newDir())).toBe(false);
    fs.mkdirSync(newDir());
    expect(prepareDataDir({}, home)).toEqual([]);
    expect(fs.readdirSync(newDir())).toEqual([]);
  });

  it("old-name variables still work with a deprecation notice; ignored when TT_SWITCH_HOME is set", () => {
    expect(prepareDataDir({ EVERY_FREE_API_HOME: "/old" }, home)).toEqual([expect.stringMatching(/EVERY_FREE_API_HOME is deprecated; use TT_SWITCH_HOME/)]);
    expect(prepareDataDir({ AGENT_SWITCH_HOME: "/older" }, home)).toEqual([expect.stringMatching(/AGENT_SWITCH_HOME is deprecated; use TT_SWITCH_HOME/)]);
    expect(prepareDataDir({ EVERY_FREE_API_HOME: "/old", AGENT_SWITCH_HOME: "/older" }, home)).toEqual([
      expect.stringMatching(/EVERY_FREE_API_HOME is deprecated; use TT_SWITCH_HOME/),
      expect.stringMatching(/AGENT_SWITCH_HOME is ignored because EVERY_FREE_API_HOME is set/),
    ]);
    expect(prepareDataDir({ EVERY_FREE_API_HOME: "/old", AGENT_SWITCH_HOME: "/older", TT_SWITCH_HOME: "/new" }, home)).toEqual([
      expect.stringMatching(/EVERY_FREE_API_HOME is ignored because TT_SWITCH_HOME is set/),
      expect.stringMatching(/AGENT_SWITCH_HOME is ignored because TT_SWITCH_HOME is set/),
    ]);
  });

  it("a folder set by env that only has an old log database keeps using it", () => {
    const dir = path.join(home, "custom");
    fs.mkdirSync(dir);
    const saved = process.env.TT_SWITCH_HOME;
    process.env.TT_SWITCH_HOME = dir;
    try {
      expect(dbPath()).toBe(path.join(dir, "tt-switch.db"));
      fs.writeFileSync(path.join(dir, "agent-switch.db"), "");
      expect(dbPath()).toBe(path.join(dir, "agent-switch.db"));
      fs.writeFileSync(path.join(dir, "every-free-api.db"), "");
      expect(dbPath()).toBe(path.join(dir, "every-free-api.db"));
      fs.writeFileSync(path.join(dir, "tt-switch.db"), "");
      expect(dbPath()).toBe(path.join(dir, "tt-switch.db"));
    } finally {
      if (saved === undefined) delete process.env.TT_SWITCH_HOME;
      else process.env.TT_SWITCH_HOME = saved;
    }
  });
});

describe("CLI (built dist, temp HOME)", () => {
  for (const o of OLD) {
    it(`first run copies ~/.${o.id} and prints one notice on stderr; later runs are quiet`, () => {
      seedOldDir(o.id);
      const r = cli(["provider", "list"]);
      expect(r.code).toBe(0);
      expect(r.err).toMatch(new RegExp(`^\\[tt-switch\\] ${o.name} is now TT Switch: copied `));
      expect(r.err.trim().split("\n")).toHaveLength(1);
      expect(r.out).toMatch(/mock/);
      expect(fs.existsSync(path.join(newDir(), "config.json"))).toBe(true);
      expect(fs.existsSync(path.join(oldDir(o.id), "config.json"))).toBe(true);
      const again = cli(["provider", "list"]);
      expect(again.err).toBe("");
    });

    it(`${o.env}: used with a deprecation notice, and install writes it under the new name`, () => {
      const dir = path.join(home, "olddata");
      env[o.env] = dir;
      const r = cli(["init", "--no-import"]);
      expect(r.code).toBe(0);
      expect(r.err).toMatch(new RegExp(`${o.env} is deprecated; use TT_SWITCH_HOME`));
      expect(fs.existsSync(path.join(dir, "config.json"))).toBe(true);
      expect(fs.existsSync(newDir())).toBe(false);
      expect(cli(["install", "pi"]).code).toBe(0);
      expect(JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers["tt-switch"].env).toEqual({ TT_SWITCH_HOME: dir });
    });

    it(`install replaces old "${o.id}" entries in all three clients (with backups); clients --json reports them first`, () => {
      env.TT_SWITCH_HOME = newDir();
      fs.writeFileSync(claudeFile(), JSON.stringify({ keep: 1, mcpServers: { other: { command: "x" }, [o.id]: { type: "stdio", ...OLD_ENTRY } } }));
      const toml = `model = "m"\n\n[mcp_servers.${o.id}]\ncommand = "/usr/bin/node"\nargs = ["/opt/old/cli.js", "serve"]\ntool_timeout_sec = 99\n`;
      fs.writeFileSync(codexFile(), toml);
      fs.writeFileSync(piFile(), JSON.stringify({ mcpServers: { [o.id]: { ...OLD_ENTRY, exposure: "direct" } } }, null, 2));
      expect(cli(["init", "--no-import"]).code).toBe(0);
      const before = JSON.parse(cli(["clients", "--json"]).out);
      expect(before.map((c: { legacy: string[] }) => c.legacy)).toEqual([[o.id], [o.id], [o.id]]);
      expect(cli(["clients"]).out).toMatch(new RegExp(`old entry "${o.id}" found, run: tt-switch install claude`));

      for (const c of ["claude", "codex", "pi"]) {
        const r = cli(["install", c]);
        expect(r.code).toBe(0);
        expect(r.out).toMatch(new RegExp(`Installed "tt-switch" .*\\(replaced the old "${o.id}" entry\\) \\(backup: `));
      }
      const claude = JSON.parse(fs.readFileSync(claudeFile(), "utf8"));
      expect(Object.keys(claude.mcpServers)).toEqual(["other", "tt-switch"]);
      expect(claude.keep).toBe(1);
      const codex = parse(fs.readFileSync(codexFile(), "utf8")) as { model: string; mcp_servers: Record<string, Record<string, unknown>> };
      expect(Object.keys(codex.mcp_servers)).toEqual(["tt-switch"]);
      expect(codex.mcp_servers["tt-switch"]).toMatchObject({ args: [CLI, "serve"], tool_timeout_sec: 99 });
      expect(codex.model).toBe("m");
      const pi = JSON.parse(fs.readFileSync(piFile(), "utf8"));
      expect(Object.keys(pi.mcpServers)).toEqual(["tt-switch"]);
      expect(pi.mcpServers["tt-switch"]).toMatchObject({ args: [CLI, "serve"], exposure: "direct" });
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
      // Installing again changes nothing: no duplicate entry.
      for (const c of ["claude", "codex", "pi"]) expect(cli(["install", c]).out).toMatch(/Already installed/);
    });

    it(`uninstall removes an old "${o.id}" entry when it is the only one`, () => {
      env.TT_SWITCH_HOME = newDir();
      fs.writeFileSync(claudeFile(), JSON.stringify({ mcpServers: { [o.id]: OLD_ENTRY } }));
      fs.writeFileSync(codexFile(), `[mcp_servers.${o.id}]\ncommand = "/usr/bin/node"\nargs = ["serve"]\n`);
      fs.writeFileSync(piFile(), JSON.stringify({ mcpServers: { keep: { command: "y" }, [o.id]: OLD_ENTRY } }));
      for (const c of ["claude", "codex", "pi"]) {
        expect(cli(["uninstall", c, "--dry-run"]).out).toMatch(new RegExp(`Would remove from .*\\(including the old "${o.id}" entry\\)`));
        const r = cli(["uninstall", c]);
        expect(r.out).toMatch(/Removed from .*\(backup: /);
        expect(cli(["uninstall", c]).out).toMatch(/Not installed/);
      }
      expect(JSON.parse(fs.readFileSync(claudeFile(), "utf8")).mcpServers).toEqual({});
      expect((parse(fs.readFileSync(codexFile(), "utf8")) as { mcp_servers?: object }).mcp_servers ?? {}).toEqual({});
      expect(JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers).toEqual({ keep: { command: "y" } });
    });
  }
});

describe("config writers with old and new names present", () => {
  it("install keeps the new entry, drops both old ones; uninstall drops all three", () => {
    const backupDir = path.join(home, "b");
    const all = { "agent-switch": OLD_ENTRY, "every-free-api": OLD_ENTRY, "tt-switch": { command: "/usr/bin/node", args: ["/x", "serve"] } };
    fs.writeFileSync(claudeFile(), JSON.stringify({ mcpServers: all }));
    fs.writeFileSync(piFile(), JSON.stringify({ mcpServers: all }));
    const codexAll =
      `[mcp_servers.agent-switch]\ncommand = "/usr/bin/node"\nargs = ["/opt/old/cli.js", "serve"]\n\n` +
      `[mcp_servers.every-free-api]\ncommand = "/usr/bin/node"\nargs = ["/opt/old/cli.js", "serve"]\n\n` +
      `[mcp_servers.tt-switch]\ncommand = "/usr/bin/node"\nargs = ["/x", "serve"]\n`;
    fs.writeFileSync(codexFile(), codexAll);
    const readAll = () => [
      Object.keys(JSON.parse(fs.readFileSync(claudeFile(), "utf8")).mcpServers),
      Object.keys((parse(fs.readFileSync(codexFile(), "utf8")) as { mcp_servers: object }).mcp_servers ?? {}),
      Object.keys(JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers),
    ];
    const both = ["every-free-api", "agent-switch"];
    expect(installServer({ type: "stdio", ...serve }, { file: claudeFile(), backupDir }).removedLegacy).toEqual(both);
    expect(installCodexServer(serve, { file: codexFile(), backupDir }).removedLegacy).toEqual(both);
    expect(installPiServer(serve, { file: piFile(), backupDir }).removedLegacy).toEqual(both);
    expect(readAll()).toEqual([["tt-switch"], ["tt-switch"], ["tt-switch"]]);
    expect(parse(fs.readFileSync(codexFile(), "utf8")).mcp_servers["tt-switch"].args).toEqual(serve.args);

    fs.writeFileSync(claudeFile(), JSON.stringify({ mcpServers: all }));
    fs.writeFileSync(piFile(), JSON.stringify({ mcpServers: all }));
    fs.writeFileSync(codexFile(), codexAll);
    expect(uninstallServer({ file: claudeFile(), backupDir }).removedLegacy).toEqual(both);
    expect(uninstallCodexServer({ file: codexFile(), backupDir }).removedLegacy).toEqual(both);
    expect(uninstallPiServer({ file: piFile(), backupDir }).removedLegacy).toEqual(both);
    expect(readAll()).toEqual([[], [], []]);
  });

  it("an old every-free-api Codex table moves to the new name with its extra keys", () => {
    const backupDir = path.join(home, "b");
    fs.writeFileSync(codexFile(), `[mcp_servers.every-free-api]\ncommand = "/usr/bin/node"\nargs = ["/old", "serve"]\ntool_timeout_sec = 42\n`);
    expect(installCodexServer(serve, { file: codexFile(), backupDir }).removedLegacy).toEqual(["every-free-api"]);
    const servers = (parse(fs.readFileSync(codexFile(), "utf8")) as { mcp_servers: Record<string, Record<string, unknown>> }).mcp_servers;
    expect(Object.keys(servers)).toEqual(["tt-switch"]);
    expect(servers["tt-switch"]).toMatchObject({ args: serve.args, tool_timeout_sec: 42 });
  });

  it("import never imports this gateway, under any of its names", () => {
    for (const name of ["tt-switch", "every-free-api", "agent-switch"]) expect(isOwnEntry(name, { command: "x" })).toBe(true);
    expect(isOwnEntry("mine", { command: "/Users/me/.tt-switch/bin/tt-switch", args: ["serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "ttsw", args: ["serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "/Users/me/.every-free-api/bin/every-free-api", args: ["serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "/Users/me/.agent-switch/bin/agent-switch", args: ["serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "efapi", args: ["serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "node", args: ["/x/tt-switch/dist/cli/index.js", "serve"] })).toBe(true);
    expect(isOwnEntry("mine", { command: "node", args: ["server.js"] })).toBe(false);
  });
});
