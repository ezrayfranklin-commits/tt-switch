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

/** Connection test result as the provider list shows it (phase-1 `TestResult.status`). */
export const TEST_STATUS_INFO: Record<
  "ok" | "warning_no_key" | "auth_failed" | "network_error",
  { label: string; variant: "default" | "secondary" | "outline" | "destructive" }
> = {
  ok: { label: "连接正常", variant: "default" },
  warning_no_key: { label: "可连接·缺 Key", variant: "secondary" },
  auth_failed: { label: "Key 无效", variant: "destructive" },
  network_error: { label: "连不上", variant: "destructive" },
}

/** Preset order in the add dialog: common platforms first, then the rest (design 0001 §4.2). */
export const PRESET_GROUPS: Array<{ label: string; kinds: string[] }> = [
  { label: "常用工具平台", kinds: ["treg", "monid", "o11", "toolrouter"] },
  { label: "其他", kinds: ["mcp", "o11-mcp", "toolrouter-mcp", "mock"] },
]

/** Chinese one-liners for the presets (the CLI's own descriptions are English). */
export const PRESET_INFO: Record<string, { label: string; description: string }> = {
  treg: { label: "Treg", description: "工具网关，一个 Token 用上千个付费数据接口，可查余额。" },
  monid: { label: "Monid", description: "4,400+ 数据接口，按接口标价，含免费 sft 工具；不填 Key 也能搜索，可查余额。" },
  o11: { label: "o11", description: "8,000+ 工具，从带额度的卡里扣费；搜索使用公开目录，可查余额。" },
  toolrouter: { label: "ToolRouter", description: "430 个工具、1,800+ 技能。免费技能可用，付费技能没有公开单价，会被自动拦截。" },
  mcp: { label: "自定义 MCP", description: "任意 MCP 服务器：本地命令（stdio）或 HTTP / SSE 地址。" },
  "o11-mcp": { label: "o11 官方 MCP", description: "o11 官方远程 MCP，只开放只读工具和 call；余额走 HTTP 接口。" },
  "toolrouter-mcp": { label: "ToolRouter 官方 MCP", description: "ToolRouter 官方 MCP，只开放 discover、use_tool 等；余额走 REST 接口。" },
  mock: { label: "Mock（离线测试）", description: "离线假数据，含免费和付费的假工具，不联网、不花钱。" },
}

export const QUICK_CAPS_USD = [0.01, 0.05, 0.1, 0.5]

/** "default" on a plain MCP server means the price is unknown (MCP publishes no prices); platforms price per tool. */
export function effectiveBilling(p: { kind: string; billing: string }): string {
  return p.billing === "default" && p.kind === "mcp" ? "unknown" : p.billing
}
