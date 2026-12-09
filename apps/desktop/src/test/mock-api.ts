import { vi } from "vitest"

import * as f from "./fixtures"

/** vi.mock factory for "@/lib/api": real helpers, fake CLI calls. */
export async function mockApiModule(importOriginal: () => Promise<typeof import("@/lib/api")>) {
  const real = await importOriginal()
  return {
    ...real,
    api: {
      providers: vi.fn(async () => f.providers),
      testProvider: vi.fn(async (id: string) => ({ id, supported: true, ok: true, message: "3 tools" })),
      balance: vi.fn(async (id: string) => ({ id, supported: true, usd: 12.5, source: "provider" })),
      clients: vi.fn(async () => f.clients),
      install: vi.fn(async (client: string) => ({ client, action: "install", dryRun: false, file: "/tmp/claude/.claude.json", changed: true, backup: "/tmp/b.json" })),
      uninstall: vi.fn(async (client: string) => ({ client, action: "uninstall", dryRun: false, file: "/tmp/claude/.claude.json", changed: true, backup: null })),
      search: vi.fn(async (query: string) => ({ query, hits: [], errors: {} })),
      capabilities: vi.fn(async () => []),
      route: vi.fn(async () => f.route),
      strategy: vi.fn(async () => f.strategy),
      setStrategy: vi.fn(async () => f.strategy),
      budget: vi.fn(async () => f.budget),
      setBudget: vi.fn(async () => ({})),
      logs: vi.fn(async () => []),
      bridgeInfo: vi.fn(async () => null),
    },
  }
}
