import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serveEntry } from "../../src/cli/main.js";
import { isStandalone, stableBinaryPath, syncBinary } from "../../src/clients/standalone.js";

let tmp: string;
const saved = process.env.AGENT_SWITCH_HOME;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "as-standalone-"));
  process.env.AGENT_SWITCH_HOME = path.join(tmp, "as");
});
afterEach(() => {
  if (saved === undefined) delete process.env.AGENT_SWITCH_HOME;
  else process.env.AGENT_SWITCH_HOME = saved;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("standalone binary helpers", () => {
  it("is not standalone under plain Node, so install keeps `node dist/cli/index.js serve`", () => {
    expect(isStandalone()).toBe(false);
    const e = serveEntry();
    expect(e.args[1]).toBe("serve");
    expect(e.args[0]).toMatch(/index\.js$/);
  });

  it("the stable copy lives in <data dir>/bin", () => {
    expect(stableBinaryPath()).toBe(path.join(tmp, "as", "bin", "agent-switch"));
  });

  it("syncBinary copies once, keeps mode 755 and the source mtime, and replaces a changed source", () => {
    const src = path.join(tmp, "src-bin");
    fs.writeFileSync(src, "v1");
    const dest = stableBinaryPath();
    expect(syncBinary(src, dest)).toEqual({ path: dest, updated: true });
    expect(fs.statSync(dest).mode & 0o777).toBe(0o755);
    expect(Math.floor(fs.statSync(dest).mtimeMs / 1000)).toBe(Math.floor(fs.statSync(src).mtimeMs / 1000));
    expect(syncBinary(src, dest).updated).toBe(false);
    fs.writeFileSync(src, "v2 longer");
    fs.utimesSync(src, new Date(), new Date(Date.now() + 5000));
    expect(syncBinary(src, dest).updated).toBe(true);
    expect(fs.readFileSync(dest, "utf8")).toBe("v2 longer");
    expect(fs.readdirSync(path.dirname(dest))).toEqual(["agent-switch"]);
  });
});
