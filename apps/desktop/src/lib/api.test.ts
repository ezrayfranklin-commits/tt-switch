import { describe, expect, it } from "vitest"

import { cli, NotInDesktopError, usd } from "./api"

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
