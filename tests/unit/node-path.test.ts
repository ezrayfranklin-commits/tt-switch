import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stableNodePath } from "../../src/clients/node-path.js";

let prefix: string;

/** A fake Homebrew prefix with Cellar/<formula>/<version>/bin/node. */
function cellarNode(formula: string, version: string): string {
  const file = path.join(prefix, "Cellar", formula, version, "bin", "node");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "");
  return file;
}

function link(target: string, at: string): void {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.rmSync(at, { force: true });
  fs.symlinkSync(target, at);
}

beforeEach(() => {
  prefix = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "as-node-")));
});
afterEach(() => fs.rmSync(prefix, { recursive: true, force: true }));

describe("stableNodePath", () => {
  it("prefers <prefix>/bin/node when it points at the running Homebrew Node", () => {
    const node = cellarNode("node@22", "22.22.0");
    link("../Cellar/node@22/22.22.0/bin/node", path.join(prefix, "bin", "node"));
    link("../Cellar/node@22/22.22.0", path.join(prefix, "opt", "node@22"));
    expect(stableNodePath(node)).toBe(path.join(prefix, "bin", "node"));
  });

  it("the chosen path still works after brew upgrade removes the old version", () => {
    const old = cellarNode("node@22", "22.22.0");
    link("../Cellar/node@22/22.22.0/bin/node", path.join(prefix, "bin", "node"));
    const chosen = stableNodePath(old);
    // brew upgrade: new version installed, links moved, old folder removed.
    const next = cellarNode("node@22", "22.23.0");
    link("../Cellar/node@22/22.23.0/bin/node", path.join(prefix, "bin", "node"));
    fs.rmSync(path.join(prefix, "Cellar", "node@22", "22.22.0"), { recursive: true });
    expect(fs.realpathSync(chosen)).toBe(next);
  });

  it("uses <prefix>/opt/<formula> when bin/node is another Node or missing (keg-only)", () => {
    const node = cellarNode("node@22", "22.22.0");
    cellarNode("node", "25.0.0");
    link("../opt/node/bin/node", path.join(prefix, "bin", "node"));
    link("../Cellar/node/25.0.0", path.join(prefix, "opt", "node"));
    link("../Cellar/node@22/22.22.0", path.join(prefix, "opt", "node@22"));
    expect(stableNodePath(node)).toBe(path.join(prefix, "opt", "node@22", "bin", "node"));
    fs.rmSync(path.join(prefix, "bin", "node"));
    expect(stableNodePath(node)).toBe(path.join(prefix, "opt", "node@22", "bin", "node"));
  });

  it("keeps execPath when no stable link exists or Node is not from Homebrew", () => {
    const node = cellarNode("node@22", "22.22.0");
    expect(stableNodePath(node)).toBe(node);
    const plain = path.join(prefix, "nvm", "versions", "node", "v22.1.0", "bin", "node");
    fs.mkdirSync(path.dirname(plain), { recursive: true });
    fs.writeFileSync(plain, "");
    expect(stableNodePath(plain)).toBe(plain);
    expect(stableNodePath(path.join(prefix, "missing"))).toBe(path.join(prefix, "missing"));
  });
});
