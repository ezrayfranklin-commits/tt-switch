import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");

function imports(dir: string): Array<{ file: string; spec: string }> {
  const out: Array<{ file: string; spec: string }> = [];
  for (const f of fs.readdirSync(path.join(SRC, dir), { recursive: true }) as string[]) {
    if (!f.endsWith(".ts")) continue;
    const text = fs.readFileSync(path.join(SRC, dir, f), "utf8");
    for (const m of text.matchAll(/from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) out.push({ file: `${dir}/${f}`, spec: m[1] ?? m[2] });
  }
  return out;
}

// Layering: core <- adapters <- gateway/clients <- cli. Core never knows concrete providers or UIs.
const RULES: Record<string, string[]> = {
  core: ["adapters", "gateway", "clients", "cli", "@modelcontextprotocol"],
  adapters: ["gateway", "clients", "cli"],
  gateway: ["adapters", "clients", "cli"],
  clients: ["adapters", "gateway", "cli"],
};

describe("module boundaries", () => {
  for (const [layer, banned] of Object.entries(RULES)) {
    it(`${layer} does not import ${banned.join(", ")}`, () => {
      const bad = imports(layer).filter(({ spec }) => banned.some((b) => spec.startsWith("@") ? spec.startsWith(b) : spec.includes(`../${b}/`)));
      expect(bad).toEqual([]);
    });
  }
});
