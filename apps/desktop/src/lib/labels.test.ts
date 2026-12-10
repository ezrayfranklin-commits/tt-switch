import { describe, expect, it } from "vitest"

import { trialBlockedReason, schemaParams } from "@/components/tool-details-sheet"
import { CANDIDATE_STATUS, candidateFix, candidateReason, exportFileName, importErrorText, logFixes, logReason, routeSummary } from "./labels"
import { route, routeNeedsKey } from "@/test/fixtures"

const STATUSES = [
  "callable",
  "needs_key",
  "disabled_by_user",
  "unavailable",
  "single_platform",
  "excluded_by_strategy",
  "billing_unknown",
  "price_unknown",
  "paid_not_authorized",
  "over_cap",
  "over_budget",
]

describe("comparison text", () => {
  it("every candidate status has a Chinese label and reason, with no CLI hint", () => {
    for (const status of STATUSES) {
      const c = { provider: "treg", status, billing: "paid", priceUsd: 0.002, rank: 1 }
      expect(CANDIDATE_STATUS[status]?.label).toMatch(/[\u4e00-\u9fff]/)
      const why = candidateReason(c, { strategy: "free-first", budget: route.budget })
      expect(why).toMatch(/[\u4e00-\u9fff]/)
      expect(why).not.toMatch(/every-free-api|--|provider set/)
    }
  })

  it("offers the matching fix per status", () => {
    expect(CANDIDATE_STATUS.needs_key.fix).toBe("key")
    expect(CANDIDATE_STATUS.paid_not_authorized.fix).toBe("paid")
    expect(CANDIDATE_STATUS.over_cap.fix).toBe("cap")
    expect(CANDIDATE_STATUS.over_budget.fix).toBe("cap")
    expect(CANDIDATE_STATUS.callable.fix).toBeUndefined()
    // Allowing paid calls would not make a tool without a price callable, so no button there.
    expect(candidateFix({ status: "paid_not_authorized", priceUsd: 0.002 })).toBe("paid")
    expect(candidateFix({ status: "paid_not_authorized", priceUsd: null })).toBeUndefined()
  })

  it("summarises a route in Chinese", () => {
    expect(routeSummary(route)).toContain("选中 mock（免费）")
    expect(routeSummary(routeNeedsKey)).toBe("现在没有可调用的供应商。候选里 1 个缺 Key、1 个未开付费，点行尾按钮处理后会立即重新比价。")
    expect(routeSummary({ ...route, routable: false })).toContain("只有一个平台")
  })
})

describe("tool drawer", () => {
  it("trial run only for enabled free tools", () => {
    expect(trialBlockedReason({ billing: "free", enabled: true, unavailable: null })).toBeNull()
    expect(trialBlockedReason({ billing: "paid", enabled: true, unavailable: null })).toContain("付费")
    expect(trialBlockedReason({ billing: "unknown", enabled: true, unavailable: null })).toContain("计费未知")
    expect(trialBlockedReason({ billing: "free", enabled: false, unavailable: null })).toContain("已关闭")
  })

  it("turns a JSON schema into parameter rows", () => {
    expect(
      schemaParams({ type: "object", required: ["q"], properties: { q: { type: "string", description: "Query" }, n: { type: ["integer", "null"] }, mode: { enum: ["a", "b"] } } }),
    ).toMatchObject([
      { name: "q", type: "string", required: true, description: "Query" },
      { name: "n", type: "integer | null", required: false },
      { name: "mode", type: "enum", description: "可选值：a、b" },
    ])
  })
})

describe("log rows (phase 4)", () => {
  const blocked = (code: string | null) => ({ status: "blocked", code, cost_usd: null })

  it("explains every block code the core stores, in Chinese", () => {
    for (const code of [...STATUSES.filter((s) => s !== "callable"), "not_free"]) {
      const text = logReason(blocked(code))
      expect(text, code).toMatch(/[\u4e00-\u9fff]/)
      expect(text, code).not.toContain("旧记录")
    }
    expect(logReason(blocked(null))).toContain("旧记录")
    expect(logReason({ status: "ok", cost_usd: 0.04 })).toBe("调用成功，花费 $0.04。")
    expect(logReason({ status: "ok", cost_usd: 0 })).toBe("调用成功，没有花钱。")
  })

  it("offers fixes only where a setting would help", () => {
    expect(logFixes(blocked("needs_key"))).toEqual(["key"])
    expect(logFixes(blocked("paid_not_authorized"))).toEqual(["paid"])
    expect(logFixes(blocked("over_cap"))).toEqual(["cap", "budget"])
    expect(logFixes(blocked("over_budget"))).toEqual(["budget"])
    expect(logFixes(blocked("disabled_by_user"))).toEqual(["tool"])
    expect(logFixes(blocked("price_unknown"))).toEqual([])
    expect(logFixes({ status: "error", code: "needs_key" })).toEqual([])
  })

  it("names exports the way the bridge accepts and translates import errors", () => {
    expect(exportFileName(new Date(2026, 11, 1, 9, 5))).toBe("every-free-api-config-2026-12-01-0905.json")
    expect(importErrorText("Config is not valid JSON")).toContain("不是有效的 JSON")
    expect(importErrorText("Invalid config:\n  - version must be 1")).toContain("不是有效的 Every Free API 配置文件")
    expect(importErrorText('providers[0]: contains a redacted value ("***")')).toContain("***")
  })
})
