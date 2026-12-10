/**
 * Real conversations: the logged-in Codex and Pi (default model) are asked to call
 * the Mock echo tool through Every Free API once. This uses the user's subscription or
 * API quota, so it needs EVERY_FREE_API_REAL_CONVERSATION=1 on top of EVERY_FREE_API_REAL_TESTS=1.
 *
 * No config file is touched. Codex gets the server through `-c mcp_servers.every-free-api.*`
 * flags; Pi gets it through a project `.pi/mcp.json` in a temp working directory, trusted
 * for this one run with `--approve`. Both run without saving a session. The test hashes
 * the real config files before and after and fails if any changed.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stableNodePath } from "../../src/clients/node-path.js";

const ON = process.env.EVERY_FREE_API_REAL_TESTS === "1" && process.env.EVERY_FREE_API_REAL_CONVERSATION === "1";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");
const NODE = stableNodePath();
const has = (bin: string) => spawnSync("sh", ["-c", `command -v ${bin}`]).status === 0;
const H = os.homedir();
const CONFIG_FILES = [
  ".codex/config.toml",
  ".codex/auth.json",
  ".codex/hooks.json",
  ".codex/AGENTS.md",
  ".pi/agent/mcp.json",
  ".pi/agent/settings.json",
  ".pi/agent/models.json",
  ".pi/agent/auth.json",
].map((f) => path.join(H, f));
const hashes = () =>
  CONFIG_FILES.map((f) => (fs.existsSync(f) ? createHash("sha256").update(fs.readFileSync(f)).digest("hex") : "missing"));
const prompt = (who: string) =>
  `This is a connectivity test. Call the MCP tool call_tool on the every-free-api server exactly once, with tool_id "mock/echo" and arguments {"text": "hello from ${who} conversation"}. Do not run shell commands or call any other tool. Then reply with the exact text the tool returned.`;

let tmp: string;
let before: string[];

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env, timeoutMs = 240_000) {
  return new Promise<{ code: number | null; out: string }>((resolve) => {
    const p = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    const t = setTimeout(() => p.kill(), timeoutMs);
    p.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out });
    });
  });
}
const events = (out: string) =>
  out
    .split("\n")
    .filter((l) => l.startsWith("{"))
    .map((l) => JSON.parse(l) as Record<string, any>);

beforeAll(() => {
  if (!ON) return;
  before = hashes();
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "as-real-conv-")));
  const r = spawnSync(process.execPath, [CLI, "init", "--no-import"], {
    env: { ...process.env, EVERY_FREE_API_HOME: path.join(tmp, "as"), CLAUDE_CONFIG_DIR: path.join(tmp, "no-claude") },
  });
  expect(r.status).toBe(0);
});
afterAll(() => {
  if (!ON) return;
  fs.rmSync(tmp, { recursive: true, force: true });
  expect(hashes(), "a real Codex or Pi config file changed").toEqual(before);
});

describe.skipIf(!ON || !has("codex"))("real conversation: Codex calls the Mock tool", () => {
  it("model calls call_tool mock/echo once and gets the text back", async () => {
    const work = path.join(tmp, "codex-work");
    fs.mkdirSync(work);
    const s = "mcp_servers.every-free-api";
    const r = await run(
      "codex",
      [
        "exec", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "--json",
        "-c", `${s}.command=${JSON.stringify(NODE)}`,
        "-c", `${s}.args=${JSON.stringify([CLI, "serve"])}`,
        "-c", `${s}.env={EVERY_FREE_API_HOME=${JSON.stringify(path.join(tmp, "as"))}}`,
        "-c", `${s}.default_tools_approval_mode="approve"`,
        prompt("codex"),
      ],
      work,
    );
    expect(r.code).toBe(0);
    const calls = events(r.out).filter((e) => e.type === "item.completed" && e.item?.type === "mcp_tool_call");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.item).toMatchObject({ server: "every-free-api", tool: "call_tool", arguments: { tool_id: "mock/echo" } });
    expect(calls[0]!.item.result.content[0].text).toBe("hello from codex conversation");
    const usage = events(r.out).find((e) => e.type === "turn.completed")?.usage;
    console.error("[codex usage]", JSON.stringify(usage));
  });
});

describe.skipIf(!ON || !has("pi"))("real conversation: Pi calls the Mock tool", () => {
  it("model calls mcp__every_free_api__call_tool once and gets the text back", async () => {
    const work = path.join(tmp, "pi-work");
    fs.mkdirSync(path.join(work, ".pi"), { recursive: true });
    const entry = { command: NODE, args: [CLI, "serve"], env: { EVERY_FREE_API_HOME: path.join(tmp, "as") }, exposure: "direct" };
    fs.writeFileSync(path.join(work, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { "every-free-api": entry } }, null, 2));
    const r = await run("pi", ["-p", "--no-session", "--approve", "--mode", "json", prompt("pi")], work);
    expect(r.code).toBe(0);
    const ev = events(r.out);
    const ends = ev.filter((e) => e.type === "tool_execution_end");
    expect(ends).toHaveLength(1);
    expect(ends[0]!.toolName).toBe("mcp__every_free_api__call_tool");
    expect(ends[0]!.result.content[0].text).toBe("hello from pi conversation");
    const usage = ev.filter((e) => e.type === "message_end" && e.message?.role === "assistant").map((e) => e.message.usage);
    console.error("[pi usage]", JSON.stringify(usage));
  });
});
