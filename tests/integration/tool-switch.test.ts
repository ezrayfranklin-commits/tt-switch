import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Design 0001 phase 3 acceptance: a tool switched off (as the desktop app does with `provider set --disable-tool`)
 * disappears from the MCP `search_tools` an agent sees, and a direct `call_tool` is refused as `disabled_by_user`
 * and logged. Real `serve` subprocess over stdio, offline (Mock provider), temp HOME.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI = path.join(ROOT, "dist/cli/index.js");

let home: string;
let env: Record<string, string>;

function json(args: string[]): any {
  const r = spawnSync(process.execPath, [CLI, ...args, "--json"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${args.join(" ")} exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

async function withServe<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [CLI, "serve"], env, stderr: "pipe" });
  const client = new Client({ name: "t", version: "0" });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

type Text = { content: Array<{ text: string }>; isError?: boolean };
const searchIds = async (c: Client, query: string) => {
  const r = (await c.callTool({ name: "search_tools", arguments: { query } })) as Text;
  return (JSON.parse(r.content[0].text).results as Array<{ id: string }>).map((h) => h.id);
};

beforeAll(() => {
  execFileSync("npx", ["tsc", "-p", "tsconfig.json"], { cwd: ROOT, stdio: "inherit" });
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "as-switch-"));
  for (const d of ["claude", "codex", "pi-agent"]) fs.mkdirSync(path.join(home, d));
  env = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    EVERY_FREE_API_HOME: path.join(home, ".every-free-api"),
    CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    CODEX_HOME: path.join(home, "codex"),
    PI_CODING_AGENT_DIR: path.join(home, "pi-agent"),
  };
  spawnSync(process.execPath, [CLI, "init", "--no-import"], { env });
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("per-tool switch through the MCP gateway (serve over stdio)", () => {
  it("a switched-off tool is hidden from search_tools and call_tool is refused as disabled_by_user and logged", async () => {
    await withServe(async (c) => expect(await searchIds(c, "echo")).toContain("mock/echo"));

    expect(json(["provider", "set", "mock", "--disable-tool", "echo"]).provider.toolPolicy).toEqual({ mode: "denylist", tools: ["echo"] });

    await withServe(async (c) => {
      expect(await searchIds(c, "echo")).not.toContain("mock/echo");
      // Other tools of the same provider are still found.
      expect(await searchIds(c, "weather")).toContain("mock/weather.lookup");
      const r = (await c.callTool({ name: "call_tool", arguments: { tool_id: "mock/echo", arguments: { text: "hi" } } })) as Text;
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(/turned off by the user/);
      const meta = JSON.parse(r.content.at(-1)!.text.replace("[every-free-api] ", ""));
      expect(meta).toMatchObject({ blocked: true, code: "disabled_by_user" });
    });

    const [last] = json(["logs", "--limit", "1"]);
    expect(last).toMatchObject({ provider: "mock", tool: "echo", status: "blocked" });
    expect(last.reason).toMatch(/turned off by the user/);

    // Turning it back on makes it visible and callable again.
    json(["provider", "set", "mock", "--enable-tool", "echo"]);
    await withServe(async (c) => {
      expect(await searchIds(c, "echo")).toContain("mock/echo");
      const r = (await c.callTool({ name: "call_tool", arguments: { tool_id: "mock/echo", arguments: { text: "back" } } })) as Text;
      expect(r.content[0].text).toBe("back");
    });
  }, 60_000);
});

describe("call --free-only (desktop trial run)", () => {
  it("runs free tools and refuses paid or unknown-price tools even when paid calls are authorized", () => {
    expect(json(["call", "mock/echo", "--free-only", "--args", '{"text":"try"}'])).toMatchObject({ ok: true, blocked: false, content: [{ type: "text", text: "try" }] });

    json(["provider", "set", "mock", "--allow-paid", "--max-cost-usd", "1"]);
    const paid = json(["call", "mock/image.generate", "--free-only", "--args", '{"prompt":"x"}']);
    expect(paid).toMatchObject({ ok: false, blocked: true, code: "not_free" });
    expect(json(["call", "mock/mystery.paid", "--free-only"])).toMatchObject({ ok: false, blocked: true });
    // Nothing was charged: no row has a positive cost.
    expect(json(["logs", "--limit", "10"]).every((r: { cost_usd: number | null }) => !r.cost_usd)).toBe(true);

    json(["provider", "set", "mock", "--disable-tool", "echo"]);
    expect(json(["call", "mock/echo", "--free-only", "--args", '{"text":"x"}'])).toMatchObject({ ok: false, code: "disabled_by_user" });

    const cap = spawnSync(process.execPath, [CLI, "call", "web.search", "--free-only", "--json"], { env, encoding: "utf8" });
    expect(cap.status).not.toBe(0);
    expect(cap.stderr).toMatch(/needs a tool id/);
  });
});
