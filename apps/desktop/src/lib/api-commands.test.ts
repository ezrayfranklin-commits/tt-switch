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
