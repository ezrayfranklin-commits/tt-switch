import { vi } from "vitest"

import * as f from "./fixtures"

/** vi.mock factory for "@/lib/api": real helpers, fake CLI calls. */
export async function mockApiModule(importOriginal: () => Promise<typeof import("@/lib/api")>) {
  const real = await importOriginal()
  return {
    ...real,
    api: {
      providers: vi.fn(async () => f.providers),
      presets: vi.fn(async () => f.presets),
      addProvider: vi.fn(async (input: { preset: string; id?: string }) => ({ ...f.providers[1], id: input.id ?? input.preset, kind: input.preset })),
      updateProvider: vi.fn(async (id: string) => f.providers.find((p) => p.id === id)!),
      setEnabled: vi.fn(async (id: string, enabled: boolean) => ({ ...f.providers.find((p) => p.id === id)!, enabled })),
      removeProvider: vi.fn(async (id: string) => ({ id, removed: true, secretsDeleted: true })),
      importPreview: vi.fn(async (client: string) => (client === "claude" ? f.claudeImport : { ...f.claudeImport, client, imported: [], skipped: [] })),
      importServers: vi.fn(async (client: string, names: string[], markFree: boolean) => ({
        ...f.claudeImport,
        client,
        dryRun: false,
        markedFree: markFree,
        imported: f.claudeImport.imported.filter((i) => names.includes(i.name)),
      })),
      openDataDir: vi.fn(async () => "/tmp/as"),
      testProvider: vi.fn(async (id: string) => ({ id, supported: true, ok: true, status: "ok", keyChecked: false, message: "3 tools" })),
      balance: vi.fn(async (id: string) => ({ id, supported: true, usd: 12.5, source: "provider" })),
      clients: vi.fn(async () => f.clients),
      install: vi.fn(async (client: string) => ({ client, action: "install", dryRun: false, file: "/tmp/claude/.claude.json", changed: true, backup: "/tmp/b.json" })),
      uninstall: vi.fn(async (client: string) => ({ client, action: "uninstall", dryRun: false, file: "/tmp/claude/.claude.json", changed: true, backup: null })),
      backups: vi.fn(async (client: string) => ({ client, file: "/tmp/codex/config.toml", backups: f.codexBackups })),
      restore: vi.fn(async (client: string, from?: string) => ({ client, action: "restore", file: "/tmp/codex/config.toml", from: from ?? f.codexBackups[0], previous: "/tmp/p.bak" })),
      search: vi.fn(async (query: string) => ({ query, hits: [], errors: {} })),
      providerTools: vi.fn(async (id: string) =>
        id === "mock" ? f.mockTools : { provider: id, source: "remote-search-only" as const, total: 0, toolPolicy: { mode: "all" as const, tools: [] }, tools: [], error: null },
      ),
      setToolEnabled: vi.fn(async (id: string) => f.providers.find((p) => p.id === id)!),
      clearToolRules: vi.fn(async (id: string) => f.providers.find((p) => p.id === id)!),
      describe: vi.fn(async (toolId: string) => (toolId === f.paidDetail.id ? f.paidDetail : f.echoDetail)),
      tryTool: vi.fn(async (_toolId: string, args: Record<string, unknown>) => ({
        ok: true,
        blocked: false,
        code: null,
        requestId: "r1",
        content: [{ type: "text", text: String(args.text ?? "") }],
        error: null,
      })),
      setKey: vi.fn(async (id: string) => ({ ...f.providers.find((p) => p.id === id)!, hasKey: true, keySource: "store" as const, keyHint: "••••9xyz" })),
      allowPaid: vi.fn(async (id: string, max: number) => ({ ...f.providers.find((p) => p.id === id)!, paidAllowed: true, maxCostPerCallUsd: max })),
      setBilling: vi.fn(async (id: string, billing: string) => ({ ...f.providers.find((p) => p.id === id)!, billing })),
      capabilities: vi.fn(async () => []),
      route: vi.fn(async () => f.route),
      strategy: vi.fn(async () => f.strategy),
      setStrategy: vi.fn(async () => f.strategy),
      budget: vi.fn(async () => f.budget),
      setBudget: vi.fn(async () => ({})),
      clearBudget: vi.fn(async () => ({})),
      logs: vi.fn(async () => f.logs),
      logsSummary: vi.fn(async () => f.logsSummary),
      saveConfigExport: vi.fn(async (name: string) => `/Users/x/Downloads/${name}`),
      configImport: vi.fn(async (_text: string, dryRun: boolean) =>
        dryRun ? f.importPreview : { ...f.importPreview, dryRun: false, backup: "/Users/x/.every-free-api/backups/config.json.20261211.bak" },
      ),
      bridgeInfo: vi.fn(async () => null),
    },
  }
}
