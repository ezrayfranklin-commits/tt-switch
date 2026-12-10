import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** The desktop app (apps/desktop) reads these --json outputs. Keep their shapes stable. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");

let home: string;
let env: NodeJS.ProcessEnv;

function json(args: string[]): any {
  const r = spawnSync(process.execPath, [CLI, ...args, "--json"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${args.join(" ")} exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

beforeAll(() => {
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { cwd: ROOT, stdio: "inherit" });
});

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
    expect(logs[0]).toMatchObject({ provider: "mock", tool: "echo", status: "ok" });
  });
});
