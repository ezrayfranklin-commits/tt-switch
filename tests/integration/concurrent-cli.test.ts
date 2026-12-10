import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const CLI = path.resolve("dist/cli/index.js");

// The desktop app loads a page with several CLI processes at once. They share one SQLite file,
// so none of them may fail with "database is locked".
describe("parallel CLI processes", () => {
  let env: NodeJS.ProcessEnv;
  beforeAll(async () => {
    if (!fs.existsSync(CLI)) await run("npx", ["tsc", "-p", "tsconfig.json"]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "efa-parallel-"));
    env = {
      ...process.env,
      HOME: path.join(dir, "home"),
      EVERY_FREE_API_HOME: path.join(dir, "as"),
      CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
      CODEX_HOME: path.join(dir, "codex"),
      PI_CODING_AGENT_DIR: path.join(dir, "pi"),
    };
    await run("node", [CLI, "init", "--no-import", "--json"], { env });
  }, 60_000);

  it("index refreshes, searches, switches and logs run side by side", async () => {
    const jobs: string[][] = [];
    for (let i = 0; i < 6; i++) {
      jobs.push(["provider", "tools", "mock", "--refresh", "--json"]);
      jobs.push(["search", "weather", "--include-disabled", "--json"]);
      jobs.push(["call", "mock/echo", "--free-only", "--args", JSON.stringify({ text: `t${i}` }), "--json"]);
      jobs.push(["logs", "--json"]);
    }
    const results = await Promise.allSettled(jobs.map((a) => run("node", [CLI, ...a], { env })));
    const failed = results.flatMap((r, i) => (r.status === "rejected" ? [`${jobs[i].join(" ")}: ${String((r.reason as Error).message)}`] : []));
    expect(failed).toEqual([]);
    const { stdout } = await run("node", [CLI, "logs", "--limit", "50", "--json"], { env });
    expect((JSON.parse(stdout) as unknown[]).length).toBe(6);
  }, 60_000);
});
