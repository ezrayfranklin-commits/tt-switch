/**
 * Real tests against the installed Codex and Pi CLIs. Off by default (npm run test:real).
 * Everything runs in temp CODEX_HOME / PI_CODING_AGENT_DIR / EVERY_FREE_API_HOME folders.
 * The real ~/.codex/config.toml and ~/.pi/agent/mcp.json are only stat'ed (never read) to prove they stay untouched.
 * No model is called, so nothing needs a login and nothing costs money.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@decimalturn/toml-patch";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stableNodePath } from "../../src/clients/node-path.js";

const REAL = process.env.EVERY_FREE_API_REAL_TESTS === "1";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");
const has = (bin: string) => spawnSync("sh", ["-c", `command -v ${bin}`]).status === 0;

let tmp: string;
let env: NodeJS.ProcessEnv;
const realFiles = [path.join(os.homedir(), ".codex", "config.toml"), path.join(os.homedir(), ".pi", "agent", "mcp.json")];
const stamp = () => realFiles.map((f) => (fs.existsSync(f) ? `${fs.statSync(f).mtimeMs}:${fs.statSync(f).size}` : "missing"));
let before: string[];

function run(cmd: string, args: string[], timeoutMs = 60_000): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env, cwd: path.join(tmp, "work") });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const t = setTimeout(() => p.kill(), timeoutMs);
    p.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out });
    });
  });
}
const as = (...args: string[]) => run(process.execPath, [CLI, ...args]);

beforeAll(() => {
  if (!REAL) return;
  before = stamp();
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "as-real-clients-")));
  for (const d of ["codex", "pi", "work"]) fs.mkdirSync(path.join(tmp, d));
  env = {
    ...process.env,
    EVERY_FREE_API_HOME: path.join(tmp, "as"),
    CODEX_HOME: path.join(tmp, "codex"),
    PI_CODING_AGENT_DIR: path.join(tmp, "pi"),
  };
});
afterAll(() => {
  if (!REAL) return;
  fs.rmSync(tmp, { recursive: true, force: true });
  expect(stamp(), "real ~/.codex/config.toml or ~/.pi/agent/mcp.json changed").toEqual(before);
});

describe.skipIf(!REAL || !has("codex"))("real: Codex sees and calls every-free-api (temp CODEX_HOME)", () => {
  it("install codex, then `codex mcp list --json` shows it; the official CLI keeps our entry when editing others", async () => {
    expect((await as("init", "--no-import")).code).toBe(0);
    expect((await as("install", "codex")).out).toMatch(/Installed "every-free-api"/);
    const list = JSON.parse((await run("codex", ["mcp", "list", "--json"])).out);
    expect(list).toContainEqual(
      expect.objectContaining({ name: "every-free-api", enabled: true, transport: expect.objectContaining({ type: "stdio", command: stableNodePath() }) }),
    );
    // Codex's own add/remove of another server must leave ours alone.
    expect((await run("codex", ["mcp", "add", "other", "--", "echo", "hi"])).code).toBe(0);
    expect((await run("codex", ["mcp", "remove", "other"])).code).toBe(0);
    expect(parse(fs.readFileSync(path.join(tmp, "codex", "config.toml"), "utf8")).mcp_servers["every-free-api"]).toMatchObject({ args: [CLI, "serve"] });
  }, 120_000);

  it("Codex app-server connects and calls mock/echo through every-free-api (no model, no login)", async () => {
    const p = spawn("codex", ["app-server"], { env, cwd: path.join(tmp, "work"), stdio: ["pipe", "pipe", "pipe"] });
    let buf = "";
    let next = 0;
    const pending = new Map<number, (m: { result?: unknown; error?: unknown }) => void>();
    p.stdout.on("data", (d) => {
      buf += d;
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        if (m.id !== undefined && pending.has(m.id)) {
          pending.get(m.id)!(m);
          pending.delete(m.id);
        }
      }
    });
    const req = <T>(method: string, params: unknown) =>
      new Promise<{ result?: T; error?: unknown }>((resolve) => {
        const id = ++next;
        pending.set(id, resolve as never);
        p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    try {
      await req("initialize", { clientInfo: { name: "every-free-api-test", version: "0" }, capabilities: null });
      p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "initialized" })}\n`);
      const status = await req<{ data: Array<{ name: string; tools: Record<string, unknown> }> }>("mcpServerStatus/list", { serverName: "every-free-api" });
      expect(Object.keys(status.result!.data.find((s) => s.name === "every-free-api")!.tools).sort()).toEqual([
        "call_tool",
        "describe_tool",
        "list_providers",
        "search_tools",
      ]);
      const thread = await req<{ thread: { id: string } }>("thread/start", { cwd: path.join(tmp, "work") });
      const call = await req<{ content: Array<{ text: string }>; isError: boolean }>("mcpServer/tool/call", {
        threadId: thread.result!.thread.id,
        server: "every-free-api",
        tool: "call_tool",
        arguments: { tool_id: "mock/echo", arguments: { text: "hello from codex" } },
      });
      expect(call.result?.isError).toBe(false);
      expect(call.result?.content[0].text).toBe("hello from codex");
    } finally {
      p.kill();
    }
  }, 120_000);
});

describe.skipIf(!REAL || !has("pi"))("real: Pi sees and connects every-free-api (temp PI_CODING_AGENT_DIR)", () => {
  it("install pi, then `pi mcp list --json` reports it connected with 4 tools", async () => {
    await as("init", "--no-import");
    expect((await as("install", "pi")).out).toMatch(/Installed "every-free-api"/);
    const r = await run("pi", ["mcp", "list", "--json"], 90_000);
    expect(r.code).toBe(0);
    const server = JSON.parse(r.out).servers.find((s: { name: string }) => s.name === "every-free-api");
    expect(server).toMatchObject({ state: "connected", scope: "global" });
    expect(server.tools.sort()).toEqual(["call_tool", "describe_tool", "list_providers", "search_tools"]);
  }, 120_000);

  it("Pi's own add/remove keeps our entry; uninstall pi removes it and Pi no longer lists it", async () => {
    expect((await run("pi", ["mcp", "add", "other", "--", "echo", "hi"])).code).toBe(0);
    expect((await run("pi", ["mcp", "remove", "other"])).code).toBe(0);
    const file = path.join(tmp, "pi", "mcp.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers["every-free-api"]).toMatchObject({ args: [CLI, "serve"] });
    expect((await as("uninstall", "pi")).out).toMatch(/Removed/);
    const r = await run("pi", ["mcp", "list", "--json"], 90_000);
    expect(JSON.parse(r.out).servers.map((s: { name: string }) => s.name)).not.toContain("every-free-api");
  }, 120_000);
});
