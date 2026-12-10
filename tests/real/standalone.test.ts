/**
 * Real test of the desktop app's standalone CLI (Node single executable application, ADR 0004), run
 * with no Node on PATH: a minimal environment (`env -i` style) with PATH=/usr/bin:/bin.
 * Off by default (npm run test:real), and skipped until the sidecar is built
 * (cd apps/desktop && npm run sidecar). Set EVERY_FREE_API_STANDALONE to test another binary, e.g. the
 * one inside a built .app.
 *
 * Everything runs in temp HOME / EVERY_FREE_API_HOME / CLAUDE_CONFIG_DIR / CODEX_HOME / PI_CODING_AGENT_DIR
 * folders. The client CLIs themselves are started by absolute path (Codex and Pi are Node scripts, so
 * they get their own Node by path), but the every-free-api server they launch sees no Node anywhere.
 * The real ~/.claude.json, ~/.codex/config.toml and ~/.pi/agent/mcp.json are only stat'ed.
 * No model is called, so nothing needs a login and nothing costs money.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REAL = process.env.EVERY_FREE_API_REAL_TESTS === "1";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The app is built for Apple silicon only (ADR 0004).
const BIN = process.env.EVERY_FREE_API_STANDALONE || path.join(ROOT, "apps/desktop/src-tauri/binaries/every-free-api-aarch64-apple-darwin");
const HAVE = REAL && process.platform === "darwin" && process.arch === "arm64" && fs.existsSync(BIN);

/** Absolute path of a client CLI, following symlinks; null if not installed. */
function which(bin: string): string | null {
  const r = spawnSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" });
  return r.status === 0 ? fs.realpathSync(r.stdout.trim()) : null;
}
/** `[command, ...args]` that starts a client without relying on PATH (Node scripts get Node by path). */
function launcher(bin: string): string[] | null {
  const p = which(bin);
  if (!p) return null;
  const head = fs.readFileSync(p).subarray(0, 64).toString();
  return head.startsWith("#!") && head.includes("node") ? [process.execPath, p] : [p];
}

const home = os.homedir();
const realFiles = [path.join(home, ".claude.json"), path.join(home, ".codex", "config.toml"), path.join(home, ".pi", "agent", "mcp.json")];
const stamp = () => realFiles.map((f) => (fs.existsSync(f) ? `${fs.statSync(f).mtimeMs}:${fs.statSync(f).size}` : "missing"));
let before: string[];
let tmp: string;
let env: NodeJS.ProcessEnv;

function run(cmd: string[], timeoutMs = 60_000): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd[0], cmd.slice(1), { env, cwd: path.join(tmp, "work") });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    const t = setTimeout(() => p.kill(), timeoutMs);
    p.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out, err });
    });
  });
}
const as = (...args: string[]) => run([BIN, ...args]);
const asJson = async (...args: string[]) => JSON.parse((await as(...args, "--json")).out);

beforeAll(() => {
  if (!HAVE) return;
  before = stamp();
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "as-real-standalone-")));
  for (const d of ["home", "claude", "codex", "pi", "work"]) fs.mkdirSync(path.join(tmp, d));
  // Minimal environment: no Node on PATH, no inherited NODE_* or tool settings.
  env = {
    PATH: "/usr/bin:/bin",
    HOME: path.join(tmp, "home"),
    EVERY_FREE_API_HOME: path.join(tmp, "as"),
    CLAUDE_CONFIG_DIR: path.join(tmp, "claude"),
    CODEX_HOME: path.join(tmp, "codex"),
    PI_CODING_AGENT_DIR: path.join(tmp, "pi"),
  };
});
afterAll(() => {
  if (!HAVE) return;
  // A client's child process (e.g. the gateway Codex started) can still be writing into tmp for a moment.
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  expect(stamp(), "a real client config changed").toEqual(before);
});

describe.skipIf(!HAVE)("real: standalone CLI without Node on PATH", () => {
  it("has no node on PATH, runs, and reads the embedded registry", async () => {
    expect((await run(["/bin/sh", "-c", "command -v node || echo none"])).out.trim()).toBe("none");
    expect((await as("--version")).code).toBe(0);
    expect((await as("init", "--no-import")).code).toBe(0);
    const caps = await asJson("capabilities");
    expect(caps.length).toBeGreaterThan(0);
  });

  it("lists providers, compares prices for a capability and calls the Mock tool", async () => {
    const providers = await asJson("provider", "status");
    expect(providers.map((p: { id: string }) => p.id)).toContain("mock");
    const route = await asJson("route", "web.search");
    expect(route).toMatchObject({ capability: "web.search", strategy: expect.any(String) });
    expect(Array.isArray(route.candidates)).toBe(true);
    const r = await as("call", "mock/echo", "--args", '{"text":"hello standalone"}');
    expect(r.code).toBe(0);
    expect(r.out).toContain("hello standalone");
  });

  it("install writes the fixed copy in <data dir>/bin into all three clients", async () => {
    const stable = path.join(tmp, "as", "bin", "every-free-api");
    for (const c of ["claude", "codex", "pi"]) {
      const r = await asJson("install", c);
      expect(r.entry).toMatchObject({ command: stable, args: ["serve"], env: { EVERY_FREE_API_HOME: path.join(tmp, "as") } });
    }
    expect(fs.statSync(stable).size).toBe(fs.statSync(BIN).size);
    expect((await as("install", "pi", "--node", "/x/node")).err).toMatch(/--node does not apply/);
  });

  const claude = launcher("claude");
  it.skipIf(!claude)("Claude Code connects (`claude mcp list`)", async () => {
    // Trust the temp work folder in the temp config so Claude Code health-checks project-free servers.
    const file = path.join(tmp, "claude", ".claude.json");
    const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
    cfg.projects = { [path.join(tmp, "work")]: { hasTrustDialogAccepted: true } };
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
    const r = await run([...claude!, "mcp", "list"], 90_000);
    expect(r.out).toMatch(/every-free-api: .*every-free-api serve - ✔ Connected/);
  }, 120_000);

  const pi = launcher("pi");
  it.skipIf(!pi)("Pi connects with the 4 gateway tools (`pi mcp list --json`)", async () => {
    const r = await run([...pi!, "mcp", "list", "--json"], 90_000);
    const server = JSON.parse(r.out).servers.find((s: { name: string }) => s.name === "every-free-api");
    expect(server).toMatchObject({ state: "connected" });
    expect(server.tools.sort()).toEqual(["call_tool", "describe_tool", "list_providers", "search_tools"]);
  }, 120_000);

  const codex = launcher("codex");
  it.skipIf(!codex)("Codex app-server connects and calls mock/echo (no model, no login)", async () => {
    const p = spawn(codex![0], [...codex!.slice(1), "app-server"], { env, cwd: path.join(tmp, "work"), stdio: ["pipe", "pipe", "pipe"] });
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
