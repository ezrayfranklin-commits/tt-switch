import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CapabilityRegistry, checkSchema, defaultRegistryDir, lintCapability, mapInput, mapOutput, type Capability } from "../../src/core/capabilities.js";

const root = defaultRegistryDir();
const schema = JSON.parse(fs.readFileSync(path.join(root, "schema/capability.schema.json"), "utf8"));
const samplesDir = path.resolve(__dirname, "../fixtures/registry-samples");
const reg = CapabilityRegistry.load();

describe("capability registry data", () => {
  it("loads the four standard capabilities", () => {
    expect(reg.list().map((c) => c.id)).toEqual(["reddit.search", "web.scrape", "web.search", "youtube.get_transcript"]);
  });

  it("every file passes the schema and cross-field lint", () => {
    for (const c of reg.list()) expect(lintCapability(c, schema)).toEqual([]);
  });

  it("all standard capabilities are read-only, retry-safe and cacheable", () => {
    for (const c of reg.list()) expect([c.sideEffect, c.safeRetry, c.cacheable]).toEqual([false, true, true]);
  });

  it("every provider binding has evidence and a check date", () => {
    for (const c of reg.list())
      for (const i of c.implementations)
        for (const b of Object.values(i.providers)) {
          expect(b.evidence.length).toBeGreaterThan(20);
          expect(b.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
  });

  it("every implementation maps its catalog sample to a valid standard output", () => {
    let checked = 0;
    for (const c of reg.list())
      for (const i of c.implementations) {
        const f = path.join(samplesDir, `${c.id}__${i.id}.json`);
        expect(fs.existsSync(f), `missing sample ${f}`).toBe(true);
        const { body } = JSON.parse(fs.readFileSync(f, "utf8"));
        const out = mapOutput(c, i, body, {});
        expect(checkSchema(c.output, out, `${c.id}/${i.id}`)).toBeNull();
        checked++;
      }
    expect(checked).toBe(10);
  });

  it("lint catches an unmapped input field", () => {
    const c = structuredClone(reg.get("web.search")!) as Capability;
    c.implementations[0].params = { query: "query" };
    expect(lintCapability(c, schema).join()).toMatch(/max_results.*neither mapped nor dropped/);
  });

  it("excluded.json lists a reason for each entry", () => {
    const ex = JSON.parse(fs.readFileSync(path.join(root, "excluded.json"), "utf8"));
    expect(ex.excluded.length).toBeGreaterThan(10);
    for (const e of ex.excluded) expect(e.reason.length).toBeGreaterThan(20);
  });
});

describe("mapping", () => {
  it("maps input names and adds fixed params", () => {
    const c = reg.get("reddit.search")!;
    expect(mapInput(c.implementations[0], { query: "mcp", sort: "top" })).toEqual({ query: "mcp", sort: "top", filter: "posts" });
    const ws = reg.get("web.search")!;
    const crawl = ws.implementations.find((i) => i.id === "crawl4ai-tools")!;
    expect(mapInput(crawl, { query: "x", max_results: 3 })).toEqual({ q: "x" });
  });

  it("applies the limit locally and reads through outputRoot", () => {
    const c = reg.get("web.search")!;
    const impl = c.implementations.find((i) => i.id === "branddev")!;
    const body = { wrap: { results: [1, 2, 3, 4].map((n) => ({ url: `u${n}`, title: `t${n}`, description: `d${n}` })) } };
    const out = mapOutput(c, impl, body, { max_results: 2 }, "wrap");
    expect(out).toEqual({ results: [{ title: "t1", url: "u1", snippet: "d1" }, { title: "t2", url: "u2", snippet: "d2" }] });
  });

  it("keyword match is deterministic", () => {
    expect(reg.match("reddit search").map((c) => c.id)[0]).toBe("reddit.search");
    expect(reg.match("youtube transcript").map((c) => c.id)[0]).toBe("youtube.get_transcript");
    expect(reg.match("scrape a page to markdown").map((c) => c.id)[0]).toBe("web.scrape");
    expect(reg.match("weather")).toEqual([]);
  });
});
