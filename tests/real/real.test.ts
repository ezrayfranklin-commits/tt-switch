/**
 * Real tests: hit the network / real Claude Code. Off by default.
 *   npm run test:real            (sets TT_SWITCH_REAL_TESTS=1)
 * None of these spend money: Treg catalog search is public and free, Claude Code's
 * `mcp list` only starts the server locally. Paid Treg calls need TREG_TOKEN *and*
 * TT_SWITCH_REAL_PAID=1 plus the user's explicit authorization.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TregAdapter } from "../../src/adapters/treg.js";
import { installServer } from "../../src/clients/claude-code.js";
import { envSetting } from "../../src/core/fsutil.js";

const REAL = envSetting("REAL_TESTS") === "1";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");

function run(cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number }): Promise<string> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env: opts.env, cwd: opts.cwd });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const t = setTimeout(() => p.kill(), opts.timeoutMs);
    p.on("close", () => {
      clearTimeout(t);
      resolve(out);
    });
    p.on("error", (e) => {
      clearTimeout(t);
      resolve(`spawn error: ${e.message}`);
    });
  });
}

describe.skipIf(!REAL)("real: Treg public catalog (free, no token)", () => {
  it("searches and describes real endpoints with official prices", async () => {
    const a = new TregAdapter({ id: "treg" });
    const tools = await a.searchTools("reddit search posts", 5);
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.some((t) => t.price.source === "official-live" && typeof t.price.value?.usd === "number")).toBe(true);
    const d = await a.describeTool(tools[0].name);
    expect(d?.inputSchema).toMatchObject({ type: "object" });
    expect((await a.testConnection()).ok).toBe(true);
  }, 60_000);
});

describe.skipIf(!REAL)("real: Claude Code accepts the installed server", () => {
  it("`claude mcp list` connects to tt-switch (temp CLAUDE_CONFIG_DIR, real config untouched)", async () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "as-real-cc-")));
    const claudeDir = path.join(tmp, "claude");
    const work = path.join(tmp, "work");
    fs.mkdirSync(claudeDir);
    fs.mkdirSync(work);
    const file = path.join(claudeDir, ".claude.json");
    // Trust only the temp folder, inside the temp config, so the health check runs.
    fs.writeFileSync(file, JSON.stringify({ projects: { [work]: { hasTrustDialogAccepted: true } } }));
    installServer({ type: "stdio", command: process.execPath, args: [CLI, "serve"], env: {} }, { file, backupDir: path.join(tmp, "b") });
    const out = await run("claude", ["mcp", "list"], {
      cwd: work,
      timeoutMs: 60_000,
      env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, TT_SWITCH_HOME: path.join(tmp, "as") },
    });
    fs.rmSync(tmp, { recursive: true, force: true });
    if (/spawn error/.test(out)) return expect.soft(out, "claude CLI not installed").toBe("");
    expect(out).toMatch(/tt-switch:.*Connected/);
  }, 90_000);
});

const PAID = REAL && envSetting("REAL_PAID") === "1" && Boolean(process.env.TREG_TOKEN);
describe.skipIf(!PAID)("real: Treg paid call (BLOCKED until the user authorizes)", () => {
  it("one cheap call with a $0.01 ceiling", async () => {
    const a = new TregAdapter({ id: "treg", token: process.env.TREG_TOKEN });
    const r = await a.callTool("crawl4ai.weather.forecast.daily", { place: "Paris" }, { maxCostUsd: 0.01 });
    expect(r.ok).toBe(true);
  }, 60_000);
});
