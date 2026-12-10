/**
 * Codex and Pi config writers and the CLI `import/install/uninstall/restore codex|pi`.
 * Offline. Everything lives in a temp HOME with CODEX_HOME and PI_CODING_AGENT_DIR pointing into it;
 * the real ~/.codex and ~/.pi are never read or written.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@decimalturn/toml-patch";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { editCodexToml, installCodexServer, readCodexServers, uninstallCodexServer } from "../../src/clients/codex.js";
import { installPiServer, readPiServers, uninstallPiServer } from "../../src/clients/pi.js";
import { stableNodePath } from "../../src/clients/node-path.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");
const FIXTURE = path.join(ROOT, "tests/fixtures/upstream-server.mjs");

let home: string;
let env: NodeJS.ProcessEnv;
const codexFile = () => path.join(home, "codex", "config.toml");
const piFile = () => path.join(home, "pi-agent", "mcp.json");
const asDir = () => path.join(home, ".every-free-api");
const serve = { command: "/usr/bin/node", args: ["/opt/as/cli.js", "serve"], env: {} };

function cli(args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

beforeAll(() => {
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { cwd: ROOT, stdio: "inherit" });
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "as-cx-"));
  fs.mkdirSync(path.join(home, "codex"));
  fs.mkdirSync(path.join(home, "pi-agent"));
  env = {
    PATH: process.env.PATH,
    HOME: home,
    EVERY_FREE_API_HOME: asDir(),
    CODEX_HOME: path.join(home, "codex"),
    PI_CODING_AGENT_DIR: path.join(home, "pi-agent"),
  };
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const CODEX_TOML = `# Codex settings, hand edited
model = "gpt-5" # keep this comment

[mcp_servers.fixture]
command = "${process.execPath}"   # aligned comment
args = ["${FIXTURE}"]
env = { FIXTURE_SECRET = "codex-secret-abc123" }
startup_timeout_sec = 20

[mcp_servers.remote]
url = "https://example.invalid/mcp"
http_headers = { Authorization = "Bearer remote-secret-xyz789" }

[mcp_servers.envauth]
url = "https://example.invalid/other"
bearer_token_env_var = "OTHER_TOKEN"

[mcp_servers.off]
command = "echo"
enabled = false

# profiles below
[profiles.fast]
model = "o4-mini"
created = 1979-05-27T07:32:00Z
`;

const PI_JSON = {
  $schema: "https://pi.dev/schemas/mcp.schema.json",
  autoEnableCodemode: true,
  mcpServers: {
    fixture: { command: process.execPath, args: [FIXTURE], env: { FIXTURE_SECRET: "pi-secret-abc123" }, exposure: "deferred" },
    remote: { url: "https://example.invalid/mcp", headers: { Authorization: "Bearer remote-secret-xyz789" } },
    expanded: { command: "x", env: { TOKEN: "${MY_TOKEN}" } },
    oauthOne: { url: "https://example.invalid/oauth", oauth: { clientId: "c" } },
  },
  customTop: 1,
};

describe("Codex config.toml writer", () => {
  it("appends its own table, keeps comments, formatting and other servers byte for byte", () => {
    fs.writeFileSync(codexFile(), CODEX_TOML, { mode: 0o644 });
    const backupDir = path.join(home, "b");
    const r = installCodexServer(serve, { file: codexFile(), backupDir });
    expect(r.changed).toBe(true);
    const text = fs.readFileSync(codexFile(), "utf8");
    expect(text.startsWith(CODEX_TOML.trimEnd())).toBe(true);
    expect(text).toContain('[mcp_servers.every-free-api]\ncommand = "/usr/bin/node"');
    const data = parse(text);
    expect(data.mcp_servers["every-free-api"]).toEqual({ command: "/usr/bin/node", args: ["/opt/as/cli.js", "serve"] });
    expect(Object.keys(data.mcp_servers)).toEqual(["fixture", "remote", "envauth", "off", "every-free-api"]);
    expect(fs.readFileSync(r.backup!, "utf8")).toBe(CODEX_TOML);
    expect(path.basename(r.backup!)).toMatch(/^codex-config\.toml\..+\.bak$/);
    expect(fs.statSync(codexFile()).mode & 0o777).toBe(0o644); // keeps the user's mode
  });

  it("repeated install is a no-op; changed install updates in place and keeps the user's extra keys", () => {
    fs.writeFileSync(codexFile(), CODEX_TOML);
    const backupDir = path.join(home, "b");
    installCodexServer(serve, { file: codexFile(), backupDir });
    expect(installCodexServer(serve, { file: codexFile(), backupDir }).changed).toBe(false);
    // The user tunes our entry by hand.
    fs.appendFileSync(codexFile(), "tool_timeout_sec = 120 # mine\n");
    const moved = { ...serve, args: ["/new/cli.js", "serve"], env: { EVERY_FREE_API_HOME: "/data" } };
    expect(installCodexServer(moved, { file: codexFile(), backupDir }).changed).toBe(true);
    const text = fs.readFileSync(codexFile(), "utf8");
    expect(text).toContain("tool_timeout_sec = 120 # mine");
    expect(text.split("[mcp_servers.every-free-api]").length).toBe(2);
    expect(parse(text).mcp_servers["every-free-api"]).toEqual({
      command: "/usr/bin/node",
      args: ["/new/cli.js", "serve"],
      tool_timeout_sec: 120,
      env: { EVERY_FREE_API_HOME: "/data" },
    });
    expect(text.startsWith(CODEX_TOML.trimEnd())).toBe(true);
  });

  it("uninstall restores the original text exactly", () => {
    fs.writeFileSync(codexFile(), CODEX_TOML);
    const backupDir = path.join(home, "b");
    installCodexServer({ ...serve, env: { EVERY_FREE_API_HOME: "/d" } }, { file: codexFile(), backupDir });
    expect(uninstallCodexServer({ file: codexFile(), backupDir }).changed).toBe(true);
    expect(fs.readFileSync(codexFile(), "utf8").trimEnd()).toBe(CODEX_TOML.trimEnd());
    expect(uninstallCodexServer({ file: codexFile(), backupDir }).changed).toBe(false);
  });

  it("handles empty files, inline and dotted mcp_servers, and refuses invalid TOML", () => {
    const entry = { command: "n", args: ["a"] };
    for (const src of ["", 'model = "x"\n', 'mcp_servers = { a = { command = "x" } }\n', 'mcp_servers.a.command = "x"\n[other]\nk = 1\n']) {
      const next = editCodexToml(src, entry);
      const before = src ? parse(src) : {};
      expect(parse(next)).toEqual({ ...before, mcp_servers: { ...(before.mcp_servers ?? {}), "every-free-api": entry } });
    }
    fs.writeFileSync(codexFile(), "[mcp_servers.a\ncommand = ");
    expect(() => installCodexServer(serve, { file: codexFile(), backupDir: path.join(home, "b") })).toThrow(/Cannot parse/);
    expect(fs.readFileSync(codexFile(), "utf8")).toBe("[mcp_servers.a\ncommand = ");
  });

  it("refuses to create a config folder that does not exist", () => {
    process.env.CODEX_HOME = path.join(home, "nope");
    try {
      expect(() => installCodexServer(serve, { backupDir: path.join(home, "b") })).toThrow(/not found/);
    } finally {
      delete process.env.CODEX_HOME;
    }
  });

  it("reads user and project servers, normalizes transports and flags env-based auth", () => {
    fs.writeFileSync(codexFile(), CODEX_TOML);
    const proj = path.join(home, "proj");
    fs.mkdirSync(path.join(proj, ".codex"), { recursive: true });
    fs.writeFileSync(path.join(proj, ".codex", "config.toml"), '[mcp_servers.projOne]\ncommand = "echo"\ncwd = "sub"\n');
    const found = readCodexServers({ file: codexFile(), projectDir: proj });
    expect(found.map((f) => `${f.scope}:${f.name}`)).toEqual(["user:fixture", "user:remote", "user:envauth", "user:off", "project:projOne"]);
    expect(found[1].entry).toMatchObject({ type: "http", headers: { Authorization: "Bearer remote-secret-xyz789" } });
    expect(found[2].entry.unsupported).toMatch(/bearer_token_env_var/);
    expect(found[3].entry.enabled).toBe(false);
    expect(found[4].entry).toMatchObject({ type: "stdio", cwd: "sub" });
  });
});

describe("Pi mcp.json writer", () => {
  it("installs with backup, keeps other keys, servers and indentation; repeated install is a no-op; uninstall reverts", () => {
    const original = `${JSON.stringify(PI_JSON, null, 4)}\n`;
    fs.writeFileSync(piFile(), original, { mode: 0o644 });
    const backupDir = path.join(home, "b");
    const r = installPiServer(serve, { file: piFile(), backupDir });
    expect(r.changed).toBe(true);
    expect(fs.readFileSync(r.backup!, "utf8")).toBe(original);
    const text = fs.readFileSync(piFile(), "utf8");
    expect(text).toMatch(/^ {4}"\$schema"/m);
    const data = JSON.parse(text);
    expect(data.customTop).toBe(1);
    expect(data.autoEnableCodemode).toBe(true);
    expect(data.mcpServers.fixture).toEqual(PI_JSON.mcpServers.fixture);
    expect(data.mcpServers["every-free-api"]).toEqual({ command: "/usr/bin/node", args: ["/opt/as/cli.js", "serve"] });
    expect(fs.statSync(piFile()).mode & 0o777).toBe(0o644);
    expect(installPiServer(serve, { file: piFile(), backupDir }).changed).toBe(false);
    // User sets exposure on our entry; reinstall with a new path keeps it.
    data.mcpServers["every-free-api"].exposure = "direct";
    fs.writeFileSync(piFile(), JSON.stringify(data, null, 4));
    installPiServer({ ...serve, env: { EVERY_FREE_API_HOME: "/d" } }, { file: piFile(), backupDir });
    expect(JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers["every-free-api"]).toMatchObject({ exposure: "direct", env: { EVERY_FREE_API_HOME: "/d" } });
    expect(uninstallPiServer({ file: piFile(), backupDir }).changed).toBe(true);
    expect(fs.readFileSync(piFile(), "utf8")).toBe(original);
  });

  it("creates mcp.json when missing, refuses invalid JSON or a missing folder", () => {
    installPiServer(serve, { file: piFile(), backupDir: path.join(home, "b") });
    expect(JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers["every-free-api"].command).toBe("/usr/bin/node");
    fs.writeFileSync(piFile(), "{ nope");
    expect(() => installPiServer(serve, { file: piFile(), backupDir: path.join(home, "b") })).toThrow(/Cannot parse/);
    expect(fs.readFileSync(piFile(), "utf8")).toBe("{ nope");
    process.env.PI_CODING_AGENT_DIR = path.join(home, "nope");
    try {
      expect(() => installPiServer(serve, { backupDir: path.join(home, "b") })).toThrow(/not found/);
    } finally {
      delete process.env.PI_CODING_AGENT_DIR;
    }
  });

  it("reads servers and flags what Every Free API cannot reproduce", () => {
    fs.writeFileSync(piFile(), JSON.stringify(PI_JSON));
    const found = readPiServers({ file: piFile() });
    expect(found.map((f) => f.name)).toEqual(["fixture", "remote", "expanded", "oauthOne"]);
    expect(found[0].entry).toMatchObject({ type: "stdio", env: { FIXTURE_SECRET: "pi-secret-abc123" } });
    expect(found[2].entry.unsupported).toMatch(/\$\{NAME\}/);
    expect(found[3].entry.unsupported).toMatch(/OAuth/);
  });
});

describe("CLI codex / pi (built dist, temp HOME)", () => {
  for (const client of ["codex", "pi"] as const) {
    const file = () => (client === "codex" ? codexFile() : piFile());
    const original = () => (client === "codex" ? CODEX_TOML : `${JSON.stringify(PI_JSON, null, 2)}\n`);

    it(`import ${client}: secrets go to secrets.json, billing unknown so calls are blocked until marked free`, () => {
      fs.writeFileSync(file(), original());
      const r = cli(["import", client]);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(new RegExp(`imported fixture \\(stdio, ${client}:user:fixture\\)`));
      expect(r.out).toMatch(/imported remote \(http/);
      expect(r.out).toMatch(/skipped (envauth|expanded):/);
      expect(r.out).toMatch(/provider set <id> --billing free/);
      const config = fs.readFileSync(path.join(asDir(), "config.json"), "utf8");
      expect(config).not.toMatch(/secret-(abc123|xyz789)/);
      expect(fs.readFileSync(path.join(asDir(), "secrets.json"), "utf8")).toContain(`${client}-secret-abc123`);
      expect(fs.readFileSync(file(), "utf8")).toBe(original()); // import never writes the client file
      const blocked = cli(["call", "fixture/add_numbers", "--args", '{"a":1,"b":2}']);
      expect(blocked.code).toBe(1);
      expect(blocked.out).toMatch(/billing for fixture\/add_numbers is unknown/);
      cli(["provider", "set", "fixture", "--billing", "free"]);
      expect(cli(["call", "fixture/add_numbers", "--args", '{"a":1,"b":2}']).out.trim()).toBe("3");
      expect(cli(["call", "fixture/env_check"]).out.trim()).toBe("FIXTURE_SECRET=set");
      // Re-import updates in place.
      cli(["import", client]);
      const ids = JSON.parse(fs.readFileSync(path.join(asDir(), "config.json"), "utf8")).providers.map((p: { id: string }) => p.id);
      expect(ids.filter((id: string) => id === "fixture")).toHaveLength(1);
    });

    it(`install/uninstall/restore ${client}`, () => {
      fs.writeFileSync(file(), original());
      expect(cli(["install", client, "--dry-run"]).out).toMatch(/Would write/);
      expect(fs.readFileSync(file(), "utf8")).toBe(original());
      const r = cli(["install", client]);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(new RegExp(`Installed "every-free-api" .*check with: ${client} mcp list`));
      const servers = client === "codex" ? parse(fs.readFileSync(file(), "utf8")).mcp_servers : JSON.parse(fs.readFileSync(file(), "utf8")).mcpServers;
      expect(servers["every-free-api"]).toMatchObject({ command: stableNodePath(), args: [CLI, "serve"], env: { EVERY_FREE_API_HOME: asDir() } });
      expect(servers.fixture).toBeDefined();
      expect(cli(["install", client]).out).toMatch(/Already installed/);
      expect(cli(["uninstall", client]).out).toMatch(/Removed/);
      expect(cli(["uninstall", client]).out).toMatch(/Not installed/);
      const backups = cli(["restore", client, "--list"]).out.trim().split("\n");
      expect(backups).toHaveLength(2);
      // Newest backup is the state with every-free-api installed: restore brings it back.
      expect(cli(["restore", client]).out).toMatch(/Restored/);
      expect(fs.readFileSync(file(), "utf8")).toContain("every-free-api");
      // Restore the oldest backup: the user's original file.
      const oldest = backups[backups.length - 1];
      expect(cli(["restore", client, "--from", oldest]).code).toBe(0);
      expect(fs.readFileSync(file(), "utf8")).toBe(original());
      expect(cli(["restore", client, "--from", "/etc/hosts"]).err).toMatch(/not a .* backup/);
    });
  }

  it("all three clients get the same upgrade-proof Node path; --node overrides it; a changed path updates in place", () => {
    env.CLAUDE_CONFIG_DIR = path.join(home, "claude");
    fs.mkdirSync(env.CLAUDE_CONFIG_DIR);
    const read = {
      claude: () => JSON.parse(fs.readFileSync(path.join(home, "claude", ".claude.json"), "utf8")).mcpServers["every-free-api"],
      codex: () => parse(fs.readFileSync(codexFile(), "utf8")).mcp_servers["every-free-api"],
      pi: () => JSON.parse(fs.readFileSync(piFile(), "utf8")).mcpServers["every-free-api"],
    };
    const stable = stableNodePath();
    // On Homebrew this is <prefix>/bin/node or <prefix>/opt/<formula>/bin/node, never a versioned Cellar folder.
    if (fs.realpathSync(process.execPath).includes("/Cellar/")) expect(stable).not.toMatch(/\/Cellar\//);
    expect(fs.realpathSync(stable)).toBe(fs.realpathSync(process.execPath));
    const fakeNode = path.join(home, "bin", "node");
    fs.mkdirSync(path.dirname(fakeNode));
    fs.symlinkSync(process.execPath, fakeNode);
    for (const client of ["claude", "codex", "pi"] as const) {
      expect(cli(["install", client]).code).toBe(0);
      expect(read[client]().command).toBe(stable);
      expect(cli(["install", client, "--node", fakeNode]).out).toMatch(/Installed/);
      expect(read[client]()).toMatchObject({ command: fakeNode, args: [CLI, "serve"] });
      expect(cli(["install", client, "--node", path.join(home, "nope")]).err).toMatch(/Node not found/);
    }
  });

  it("unknown client is rejected", () => {
    expect(cli(["install", "cursor"]).err).toMatch(/Unknown client "cursor". Supported: claude, codex, pi/);
  });
});
