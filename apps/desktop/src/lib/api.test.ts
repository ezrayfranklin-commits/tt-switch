import { describe, expect, it } from "vitest"

import { cli, NotInDesktopError, providerArgs, usd } from "./api"
import { shortPath } from "./paths"

describe("usd", () => {
  it("formats unknown, free and paid prices", () => {
    expect(usd(null)).toBe("未知")
    expect(usd(undefined)).toBe("未知")
    expect(usd(0)).toBe("免费")
    expect(usd(0.04)).toBe("$0.04")
    expect(usd(1.5)).toBe("$1.5")
  })
})

describe("cli", () => {
  it("refuses to run outside the desktop app", async () => {
    await expect(cli(["provider", "status"])).rejects.toBeInstanceOf(NotInDesktopError)
  })
})

describe("providerArgs", () => {
  it("sends the key over stdin only", () => {
    const r = providerArgs({ preset: "monid", keyMode: "store", key: "sk-secret-1234", allowPaid: true, maxCostUsd: 0.05 }, "add")
    expect(r.args).toEqual(["provider", "add", "monid", "--key-stdin", "--allow-paid", "--max-cost-usd", "0.05"])
    expect(r.args.join(" ")).not.toContain("sk-secret")
    expect(r.stdin).toBe("sk-secret-1234")
  })

  it("keeps, clears or points at an env var when editing", () => {
    expect(providerArgs({ preset: "monid", keyMode: "keep", allowPaid: false }, "set", "monid")).toEqual({
      args: ["provider", "set", "monid", "--no-allow-paid"],
      stdin: null,
    })
    expect(providerArgs({ preset: "monid", keyMode: "clear", allowPaid: false }, "set", "monid").args).toContain("--clear-key")
    expect(providerArgs({ preset: "monid", keyMode: "env", keyEnv: "MY_KEY", allowPaid: false }, "set", "monid").args).toEqual([
      "provider", "set", "monid", "--key-env", "MY_KEY", "--no-allow-paid",
    ])
  })

  it("sends notes and website with = so a leading dash stays a value; empty clears", () => {
    expect(providerArgs({ preset: "monid", keyMode: "none", allowPaid: false, name: "M", notes: "-work", website: "https://a.b" }, "add").args).toEqual([
      "provider", "add", "monid", "--name", "M", "--notes=-work", "--website=https://a.b",
    ])
    const cleared = providerArgs({ preset: "monid", keyMode: "keep", allowPaid: false, notes: "", website: "" }, "set", "monid").args
    expect(cleared).toContain("--notes=")
    expect(cleared).toContain("--website=")
    expect(providerArgs({ preset: "monid", keyMode: "keep", allowPaid: false }, "set", "monid").args.join(" ")).not.toMatch(/notes|website/)
  })

  it("adds an MCP server with its secrets on stdin", () => {
    const r = providerArgs(
      {
        preset: "mcp",
        keyMode: "none",
        allowPaid: false,
        billing: "free",
        transport: { type: "stdio", command: "npx", args: ["-y", "pkg"] },
        secrets: { env: { API_KEY: "v-secret" }, headers: {} },
      },
      "add",
    )
    expect(r.args).toEqual(["provider", "add", "mcp", "--billing", "free", "--command", "npx", "--arg=-y", "--arg=pkg", "--secrets-stdin"])
    expect(JSON.parse(r.stdin!)).toEqual({ env: { API_KEY: "v-secret" }, headers: {} })
  })

  it("edits MCP secrets with --secrets-merge on stdin; the key never reaches the arguments", () => {
    const r = providerArgs(
      { preset: "mcp", keyMode: "keep", allowPaid: false, secrets: { env: {}, headers: { Authorization: "Bearer fake-k" } }, secretsMerge: true },
      "set",
      "web",
    )
    expect(r.args).toEqual(["provider", "set", "web", "--no-allow-paid", "--secrets-stdin", "--secrets-merge"])
    expect(r.args.join(" ")).not.toContain("fake-k")
    expect(JSON.parse(r.stdin!)).toEqual({ env: {}, headers: { Authorization: "Bearer fake-k" } })
    // Adding always writes the whole bundle.
    const add = providerArgs({ preset: "mcp", keyMode: "none", allowPaid: false, secrets: { env: {}, headers: { A: "b" } }, secretsMerge: true }, "add")
    expect(add.args).not.toContain("--secrets-merge")
  })
})

describe("shortPath", () => {
  it("shortens home folders only", () => {
    expect(shortPath("/Users/alice/.claude.json")).toBe("~/.claude.json")
    expect(shortPath("/home/ezra/.codex/config.toml")).toBe("~/.codex/config.toml")
    expect(shortPath("C:\\Users\\ezra\\.claude.json")).toBe("~\\.claude.json")
    expect(shortPath("/tmp/claude/.claude.json")).toBe("/tmp/claude/.claude.json")
  })
})
