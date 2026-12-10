import { createAdapter } from "../adapters/index.js";
import path from "node:path";
import { CapabilityRegistry, defaultRegistryDir } from "../core/capabilities.js";
import { dbPath, loadConfig } from "../core/config.js";
import { dataDir } from "../core/fsutil.js";
import { redactString } from "../core/redact.js";
import { type RegisteredProvider, Router } from "../core/router.js";
import { Storage } from "../core/storage.js";
import type { AppConfig } from "../core/types.js";

/** Log to stderr (stdout is the MCP channel in serve mode). Always redacted. */
export function logErr(msg: string): void {
  process.stderr.write(`[every-free-api] ${redactString(msg)}\n`);
}

/** Composition root: config -> adapters -> router. */
export function openRuntime(opts: { cfg?: AppConfig; db?: string; verbose?: boolean } = {}): { router: Router; storage: Storage; cfg: AppConfig } {
  const cfg = opts.cfg ?? loadConfig();
  const registered: RegisteredProvider[] = [];
  for (const p of cfg.providers) {
    if (!p.enabled) continue;
    try {
      registered.push({ config: p, adapter: createAdapter(p) });
    } catch (e) {
      logErr(`provider ${p.id} skipped: ${(e as Error).message}`);
    }
  }
  const storage = new Storage(opts.db ?? dbPath());
  const router = new Router(storage, registered, opts.verbose === false ? () => {} : logErr, {
    registry: loadRegistry(),
    routing: cfg.routing,
    budget: cfg.budget,
  });
  return { router, storage, cfg };
}

/** Built-in registry plus local additions in ~/.every-free-api/registry/capabilities (same id overrides). */
export function loadRegistry(): CapabilityRegistry {
  const local = path.join(dataDir(), "registry");
  try {
    return CapabilityRegistry.load([defaultRegistryDir(), local]);
  } catch (e) {
    logErr(`local registry ignored: ${(e as Error).message}`);
    return CapabilityRegistry.load([defaultRegistryDir()]);
  }
}
