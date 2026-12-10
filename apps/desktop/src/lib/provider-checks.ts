import { useSyncExternalStore } from "react"
import { toast } from "sonner"

import { api, type ProviderStatus, type TestResult } from "@/lib/api"
import { effectiveBilling } from "@/lib/labels"
import { ALL_PAID_KINDS } from "@/lib/provider-meta"

/**
 * Connection-test results and balances for this app session.
 * Kept outside the providers page so they survive switching to the add/edit page and back.
 */
export type Balance = { usd: number | null; at: Date; note?: string | null; error?: string }

type State = { tests: Record<string, TestResult>; balances: Record<string, Balance>; busy: ReadonlySet<string>; asked: ReadonlySet<string> }

const empty = (): State => ({ tests: {}, balances: {}, busy: new Set(), asked: new Set() })
let state: State = empty()
const listeners = new Set<() => void>()

function set(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}

export function useProviderChecks(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

/** Tests only: start from a clean session. */
export function resetProviderChecks() {
  state = empty()
}

export function forgetProvider(id: string) {
  const tests = { ...state.tests }
  const balances = { ...state.balances }
  delete tests[id]
  delete balances[id]
  set({ tests, balances })
}

async function withBusy<T>(tag: string, run: () => Promise<T>): Promise<T> {
  set({ busy: new Set(state.busy).add(tag) })
  try {
    return await run()
  } finally {
    const b = new Set(state.busy)
    b.delete(tag)
    set({ busy: b })
  }
}

export const missingKey = (p: ProviderStatus) => p.needsKey && !p.hasKey
export const canQueryBalance = (p: ProviderStatus) => p.canBalance && !missingKey(p)

/**
 * What keeps a provider from being called, first problem only (the card shows one fix at a time):
 * - key: it needs a key and has none;
 * - billing: a custom provider whose billing is unknown, so every call is blocked;
 * - paid: every tool is paid (Treg, or billing set to paid) and paid calls are not allowed;
 * - price: a custom provider marked paid. MCP servers publish no prices, and unknown-price paid calls are always blocked.
 */
export type ProviderIssue = "key" | "billing" | "paid" | "price"

export function providerIssue(p: ProviderStatus): ProviderIssue | null {
  if (missingKey(p)) return "key"
  const billing = effectiveBilling(p)
  if (billing === "unknown") return "billing"
  if (p.kind === "mcp" && billing === "paid") return "price"
  if ((ALL_PAID_KINDS.includes(p.kind) || billing === "paid") && !(p.paidAllowed && p.maxCostPerCallUsd != null)) return "paid"
  return null
}

/** A provider counts once it is enabled and nothing blocks its calls. The offline Mock does not count. */
export const usableProvider = (p: ProviderStatus) => p.enabled && p.kind !== "mock" && !p.error && providerIssue(p) == null

/** Run the free connection test and toast the result. `onFixKey` adds a 「立即填 Key」 action. */
export async function testProvider(p: ProviderStatus, onFixKey?: () => void) {
  await withBusy(`test:${p.id}`, async () => {
    let r: TestResult
    try {
      r = await api.testProvider(p.id)
    } catch (e) {
      toast.error(`${p.name} 测试失败`, { description: e instanceof Error ? e.message : String(e) })
      return
    }
    set({ tests: { ...state.tests, [p.id]: r } })
    if (r.balanceUsd !== undefined) set({ balances: { ...state.balances, [p.id]: { usd: r.balanceUsd ?? null, at: new Date() } } })
    const fix = onFixKey ? { label: "立即填 Key", onClick: onFixKey } : undefined
    if (!r.supported) toast.info(`${p.name} 不支持连接测试`)
    else if (r.status === "ok") toast.success(`${p.name} 连接正常`, { description: r.keyChecked ? `Key 有效。${r.message}` : r.message })
    else if (r.status === "warning_no_key") toast.warning(`${p.name} 可以连上，但还没填 API Key，暂时不能调用工具`, { action: fix })
    else if (r.status === "auth_failed")
      toast.error(`${p.name} 的 API Key 无效或已过期`, {
        description: "请检查是否复制完整、有没有多余空格。",
        action: onFixKey ? { label: "重新填写", onClick: onFixKey } : undefined,
      })
    else toast.error(`连不上 ${p.name}`, { description: r.message })
  })
}

/** Read the balance (free). `quiet` skips the error toast (automatic refresh). */
export async function queryBalance(p: ProviderStatus, quiet = false) {
  set({ asked: new Set(state.asked).add(p.id) })
  await withBusy(`balance:${p.id}`, async () => {
    try {
      const r = await api.balance(p.id)
      set({ balances: { ...state.balances, [p.id]: { usd: r.usd ?? null, at: new Date(), note: r.note } } })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      set({ balances: { ...state.balances, [p.id]: { usd: null, at: new Date(), error } } })
      if (!quiet) toast.error(`${p.name} 余额读取失败`, { description: error })
    }
  })
}

/** Query each balance once per session (the list calls this on load). */
export function queryBalancesOnce(rows: ProviderStatus[]) {
  for (const p of rows) if (p.enabled && canQueryBalance(p) && !state.asked.has(p.id)) void queryBalance(p, true)
}
