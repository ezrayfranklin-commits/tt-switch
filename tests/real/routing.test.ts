/**
 * Real price comparison for a standard capability. Off by default (npm run test:real).
 * Pulls live prices from the public, no-key catalogs of Treg, o11 and Monid and runs one
 * comparison and route plan. No key, no account, no tool call, no money spent.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MonidAdapter } from "../../src/adapters/monid.js";
import { O11Adapter } from "../../src/adapters/o11.js";
import { TregAdapter } from "../../src/adapters/treg.js";
import { CapabilityRegistry } from "../../src/core/capabilities.js";
import { Router } from "../../src/core/router.js";
import { Storage } from "../../src/core/storage.js";
import type { ProviderConfig } from "../../src/core/types.js";
import { envSetting } from "../../src/core/fsutil.js";

const REAL = envSetting("REAL_TESTS") === "1";

const cfg = (id: string, kind: string, paid = false): ProviderConfig => ({
  id,
  name: id,
  kind,
  enabled: true,
  authorization: paid ? { allowPaid: true, maxCostPerCallUsd: 0.01 } : { allowPaid: false },
  createdAt: "",
});

describe.skipIf(!REAL)("real: capability price comparison from free public catalogs", () => {
  it("compares reddit.search across Treg, o11 and Monid with live prices; nothing is called without a key", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "as-real-routing-"));
    const storage = new Storage(path.join(dir, "db.sqlite"));
    const treg = new TregAdapter({ id: "treg" });
    const o11 = new O11Adapter({ id: "o11" });
    const monid = new MonidAdapter({ id: "monid" });
    const router = new Router(
      storage,
      [
        { config: cfg("treg", "treg", true), adapter: treg },
        { config: cfg("o11", "o11"), adapter: o11 },
        { config: cfg("monid", "monid"), adapter: monid },
      ],
      () => {},
      { registry: CapabilityRegistry.load() },
    );
    try {
      const c = await router.compare("reddit.search", { strategy: "lowest-cost" });
      const byProvider = Object.fromEntries(c.candidates.map((x) => [x.provider, x]));
      // All three catalogs list the same ScrapeCreators upstream.
      expect(Object.keys(byProvider).sort()).toEqual(["monid", "o11", "treg"]);
      for (const x of c.candidates) {
        expect(x.status).toBe("needs_key");
        expect(x.implementation).toBe("scrapecreators");
      }
      // Treg and Monid publish official live prices; o11 only a captured estimate.
      expect(byProvider.treg.priceSource).toBe("official-live");
      expect(byProvider.monid.priceSource).toBe("official-live");
      expect(["local-estimate", "unknown"]).toContain(byProvider.o11.priceSource);
      for (const p of ["treg", "monid"]) {
        expect(typeof byProvider[p].priceUsd).toBe("number");
        expect(byProvider[p].priceUsd!).toBeGreaterThan(0);
        expect(byProvider[p].priceUsd!).toBeLessThan(0.05);
      }
      // No key anywhere => nothing to route to, and a call is refused before any network call.
      expect(c.order).toEqual([]);
      const res = await router.callCapability("reddit.search", { query: "model context protocol" }, { strategy: "lowest-cost" });
      expect(res.ok).toBe(false);
      expect(res.blocked).toBe(true);
      expect(storage.spentUsd()).toBe(0);
      // Print the table so the real run leaves a record.
      process.stdout.write(
        `[real compare reddit.search]\n${c.candidates.map((x) => `  ${x.toolId}  ${x.priceUsd == null ? "unknown" : `$${x.priceUsd}`}  ${x.priceSource}  ${x.status}`).join("\n")}\n`,
      );

      // Same comparison for web.search: several upstreams, ordered by price once keys exist.
      const w = await router.compare("web.search", { strategy: "lowest-cost" });
      const tregPrices = w.candidates.filter((x) => x.provider === "treg" && x.priceUsd != null);
      expect(tregPrices.length).toBeGreaterThanOrEqual(3);
      // Single-platform rule (ADR-0002, 2026-12-09): Treg-only crawl4ai is excluded, every listed implementation is on 2+ platforms.
      expect(w.routable).toBe(true);
      expect(w.candidates.some((x) => x.tool.startsWith("crawl4ai."))).toBe(false);
      const impls = new Map<string, Set<string>>();
      for (const x of w.candidates) impls.set(x.implementation, (impls.get(x.implementation) ?? new Set()).add(x.providerKind));
      for (const [impl, kinds] of impls) expect(kinds.size, impl).toBeGreaterThanOrEqual(2);
      process.stdout.write(
        `[real compare web.search]\n${w.candidates.map((x) => `  ${x.toolId}  ${x.priceUsd == null ? "unknown" : `$${x.priceUsd}`}  ${x.priceSource}  ${x.status}`).join("\n")}\n`,
      );
    } finally {
      await router.close();
      storage.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
