import { describe, expect, it } from "vitest"

import { trialBlockedReason, schemaParams } from "@/components/tool-details-sheet"
import { CANDIDATE_STATUS, candidateFix, candidateReason, routeSummary } from "./labels"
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
