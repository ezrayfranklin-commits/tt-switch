import type { Billing, Strategy } from "./api"

export const STRATEGY_INFO: Record<Strategy, { label: string; description: string }> = {
  "free-only": { label: "只用免费", description: "只调用免费工具，付费工具一律跳过。" },
  "free-first": { label: "免费优先", description: "先用免费工具，没有可用的免费工具时再按授权使用付费工具。默认策略。" },
  "lowest-cost": { label: "最低价", description: "在已知价格且已授权的工具里选最便宜的。" },
  manual: { label: "手动顺序", description: "按设置里的供应商顺序依次尝试。" },
}

export const BILLING_INFO: Record<Billing, { label: string; variant: "secondary" | "outline" | "destructive" }> = {
  free: { label: "免费", variant: "secondary" },
  paid: { label: "付费", variant: "outline" },
  unknown: { label: "计费未知", variant: "destructive" },
}

export const STATUS_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  callable: "default",
  needs_key: "destructive",
  unavailable: "destructive",
  single_platform: "outline",
  excluded_by_strategy: "outline",
  billing_unknown: "destructive",
  price_unknown: "destructive",
  paid_not_authorized: "secondary",
  over_cap: "secondary",
  over_budget: "secondary",
}

export const WINDOW_LABEL = { day: "每天", month: "每月", all: "累计" } as const
