import { beforeEach, describe, expect, it, vi } from "vitest"

const invoke = vi.fn()
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: (...a: unknown[]) => invoke(...a) }))

const { api } = await import("./api")

beforeEach(() => {
  invoke.mockReset()
  invoke.mockResolvedValue(JSON.stringify({ provider: { id: "treg" }, ok: true, hits: [] }))
})

const argsOf = () => invoke.mock.calls[0][1].args as string[]

describe("phase 3 CLI commands", () => {
  it("trial run always carries --free-only and the args as JSON", async () => {
    await api.tryTool("mock/echo", { text: "hi" })
    expect(invoke).toHaveBeenCalledWith("every_free_api", { args: ["call", "mock/echo", "--free-only", "--args", '{"text":"hi"}'] })
  })

  it("switches one tool with the = form, so a name starting with - stays an argument", async () => {
    await api.setToolEnabled("mock", "echo", false)
    expect(argsOf()).toEqual(["provider", "set", "mock", "--disable-tool=echo"])
    invoke.mockClear()
    await api.setToolEnabled("mock", "-x", true)
    expect(argsOf()).toEqual(["provider", "set", "mock", "--enable-tool=-x"])
  })

  it("sends a key from the fix dialog over stdin only", async () => {
    await api.setKey("treg", "sk-secret-9999")
    const [cmd, payload] = invoke.mock.calls[0]
    expect(cmd).toBe("every_free_api_stdin")
    expect(payload.args.join(" ")).not.toContain("sk-secret")
    expect(payload.stdin).toBe("sk-secret-9999")
  })

  it("search passes the provider filter and asks for switched-off tools", async () => {
    await api.search("reddit  posts", { provider: "treg", includeDisabled: true, limit: 30 })
    expect(argsOf()).toEqual(["search", "reddit", "posts", "--provider", "treg", "--include-disabled", "--limit", "30"])
  })
})

describe("phase 4 CLI commands", () => {
  it("marks a provider's billing and allows paid calls with a cap", async () => {
    await api.setBilling("web", "free")
    expect(argsOf()).toEqual(["provider", "set", "web", "--billing", "free"])
    invoke.mockClear()
    await api.allowPaid("treg", 0.05)
    expect(argsOf()).toEqual(["provider", "set", "treg", "--allow-paid", "--max-cost-usd", "0.05"])
  })

  it("saves the provider order with the = form; an empty list clears it", async () => {
    await api.setStrategy({ strategy: "manual", maxAttempts: 5, providerOrder: ["treg", "mock"] })
    expect(argsOf()).toEqual(["strategy", "manual", "--max-attempts", "5", "--order=treg,mock"])
    invoke.mockClear()
    await api.setStrategy({ providerOrder: [] })
    expect(argsOf()).toEqual(["strategy", "--order="])
  })

  it("asks for the summary of the budget window and clears every global limit", async () => {
    await api.logsSummary("day")
    expect(argsOf()).toEqual(["logs", "summary", "--window", "day"])
    invoke.mockClear()
    await api.clearBudget()
    expect(argsOf()).toEqual(["budget", "set", "--clear"])
  })

  it("sends an imported config over stdin, previewing with --dry-run first", async () => {
    const text = '{"version":1,"providers":[]}'
    await api.configImport(text, true)
    const [cmd, payload] = invoke.mock.calls[0]
    expect(cmd).toBe("every_free_api_stdin")
    expect(payload.args).toEqual(["config", "import", "--stdin", "--dry-run"])
    expect(payload.stdin).toBe(text)
    invoke.mockClear()
    await api.configImport(text, false)
    expect(invoke.mock.calls[0][1].args).toEqual(["config", "import", "--stdin"])
  })

  it("exports through the dedicated command, never with --out", async () => {
    invoke.mockResolvedValueOnce("/Users/x/Downloads/every-free-api-config-2026-12-11-1530.json")
    const path = await api.saveConfigExport("every-free-api-config-2026-12-11-1530.json")
    expect(invoke).toHaveBeenCalledWith("save_config_export", { name: "every-free-api-config-2026-12-11-1530.json" })
    expect(path).toContain("Downloads")
  })
})
