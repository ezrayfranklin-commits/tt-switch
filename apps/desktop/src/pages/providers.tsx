// Provider list: one large card per provider, drag handle, hover actions, balance on the right, empty state with
// platform cards, and a closing hint once a client is connected. Ported from CC Switch src/components/providers/{ProviderList,ProviderCard,ProviderCardActions,
// ProviderEmptyState}.tsx (https://github.com/farion1231/cc-switch, MIT, Copyright (c) 2025 Jason Young).
import { useEffect, useState, type MouseEvent, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from "@dnd-kit/core"
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  ClockIcon,
  CopyIcon,
  CircleCheckIcon,
  DownloadIcon,
  GripVerticalIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SettingsIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { ImportMcpDialog } from "@/components/import-mcp-dialog"
import { QueryState } from "@/components/page"
import { ProviderIcon } from "@/components/provider-icon"
import type { EditorFocus } from "@/components/provider-editor"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, usd, type ClientStatus, type ProviderStatus, type TestResult } from "@/lib/api"
import { PRESET_INFO, TEST_STATUS_INFO } from "@/lib/labels"
import {
  forgetProvider,
  missingKey,
  providerIssue,
  queryBalance,
  queryBalancesOnce,
  testProvider,
  usableProvider,
  useProviderChecks,
  type Balance,
} from "@/lib/provider-checks"
import { PLATFORM_KINDS, websiteOf } from "@/lib/provider-meta"
import { cn } from "@/lib/utils"
import { displayOrder } from "@/pages/settings"

export type EditFocus = EditorFocus

/** The paid-call cap the 「未开付费」 quick action sets. */
export const QUICK_PAID_CAP_USD = 0.05

function when(d: Date): string {
  const s = Math.round((Date.now() - d.getTime()) / 1000)
  if (s < 60) return "刚刚"
  if (s < 3600) return `${Math.round(s / 60)} 分钟前`
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
}

/**
 * Order after dropping `active` on `over`: `shown` is the list order, `write` the route order to save.
 * Manual strategy only uses the providers in its saved list, so it keeps that set and only changes their order.
 */
export function droppedOrder(order: string[], active: string, over: string, strategy: string | undefined, saved: string[]) {
  if (active === over) return null
  const shown = arrayMove(order, order.indexOf(active), order.indexOf(over))
  return { shown, write: strategy === "manual" && saved.length ? shown.filter((id) => saved.includes(id)) : shown }
}

/** Drag only up and down (CC Switch's vertical modifier). */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

const isFromControl = (e: MouseEvent) => Boolean((e.target as HTMLElement).closest("button, a, input, [role=switch], [role=menuitem]"))

export function ProvidersPage({
  onAdd,
  onEdit,
}: {
  onAdd: (preset?: string, copyOf?: ProviderStatus) => void
  onEdit: (p: ProviderStatus, focus?: EditFocus) => void
}) {
  const qc = useQueryClient()
  const q = useCli(["providers"], api.providers)
  const strategy = useCli(["strategy"], api.strategy)
  const month = useCli(["logs-summary", "month"], () => api.logsSummary("month"))
  const clients = useCli(["clients"], api.clients)
  const checks = useProviderChecks()
  const [removing, setRemoving] = useState<ProviderStatus | null>(null)
  const [enabling, setEnabling] = useState<Set<string>>(new Set())
  const [dragged, setDragged] = useState<string[] | null>(null)

  const rows = q.data ?? []
  const saved = strategy.data?.providerOrder ?? []
  const order = dragged ?? displayOrder(saved, rows)
  const sorted = order.map((id) => rows.find((p) => p.id === id)).filter((p): p is ProviderStatus => p != null)
  const spent = (id: string) => month.data?.byProvider.find((b) => b.provider === id)?.costUsd

  useEffect(() => {
    if (q.data) queryBalancesOnce(q.data)
  }, [q.data])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  async function onDragEnd(e: DragEndEvent) {
    const d = e.over ? droppedOrder(order, String(e.active.id), String(e.over.id), strategy.data?.strategy, saved) : null
    if (!d) return
    setDragged(d.shown)
    const write = d.write
    try {
      await api.setStrategy({ providerOrder: write })
      await qc.invalidateQueries({ queryKey: ["strategy"] })
      toast.success("已保存供应商顺序", { description: "价格相同时，排在前面的供应商优先。" })
    } catch (err) {
      toast.error("顺序保存失败", { description: errorText(err) })
    } finally {
      setDragged(null)
    }
  }

  async function setEnabled(p: ProviderStatus, on: boolean) {
    setEnabling((s) => new Set(s).add(p.id))
    try {
      await api.setEnabled(p.id, on)
      toast.success(on ? `已启用 ${p.name}` : `已关闭 ${p.name}`, { description: on ? undefined : "Agent 不会再看到它的工具。" })
      await qc.invalidateQueries({ queryKey: ["providers"] })
    } catch (e) {
      toast.error("操作失败", { description: errorText(e) })
    } finally {
      setEnabling((s) => {
        const n = new Set(s)
        n.delete(p.id)
        return n
      })
    }
  }

  /** One-click fixes from the card badges. */
  async function quickFix(p: ProviderStatus, fix: "free" | "paid") {
    try {
      if (fix === "free") await api.setBilling(p.id, "free")
      else await api.allowPaid(p.id, QUICK_PAID_CAP_USD)
      toast.success(fix === "free" ? `已把 ${p.name} 标为免费` : `已允许 ${p.name} 付费调用`, {
        description: fix === "free" ? "它的工具现在可以调用了。" : `单次最多 $${QUICK_PAID_CAP_USD}，可在编辑里修改。`,
      })
      await qc.invalidateQueries({ queryKey: ["providers"] })
    } catch (e) {
      toast.error("操作失败", { description: errorText(e) })
    }
  }

  async function remove(p: ProviderStatus) {
    try {
      const r = await api.removeProvider(p.id)
      toast.success(`已删除 ${p.name}`, { description: r.secretsDeleted ? "保存在本机的 Key 也已删除。" : undefined })
      forgetProvider(p.id)
      await qc.invalidateQueries({ queryKey: ["providers"] })
    } catch (e) {
      toast.error("删除失败", { description: errorText(e) })
    }
  }

  return (
    <div className="flex flex-col gap-4 px-6 pt-2 pb-6">
      <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
        {rows.length === 0 ? (
          <EmptyState onAdd={onAdd} />
        ) : (
          <>
            <PoolSummary rows={rows} clients={clients.data ?? []} strategy={strategy.data?.strategy} />
            <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragEnd={onDragEnd}>
              <SortableContext items={order} strategy={verticalListSortingStrategy}>
                <ul className="flex flex-col gap-3" aria-label="供应商列表">
                  {sorted.map((p) => (
                    <ProviderCard
                      key={p.id}
                      p={p}
                      balance={checks.balances[p.id]}
                      spentUsd={spent(p.id)}
                      test={checks.tests[p.id]}
                      testing={checks.busy.has(`test:${p.id}`)}
                      loadingBalance={checks.busy.has(`balance:${p.id}`)}
                      enabling={enabling.has(p.id)}
                      onEnable={(on) => setEnabled(p, on)}
                      onEdit={(focus) => onEdit(p, focus)}
                      onTest={() => testProvider(p, () => onEdit(p, "key"))}
                      onBalance={() => queryBalance(p)}
                      onCopy={() => onAdd(p.kind, p)}
                      onRemove={() => setRemoving(p)}
                      onQuickFix={(fix) => quickFix(p, fix)}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
          </>
        )}
      </QueryState>
      {rows.length ? <ClosingHint usable={rows.filter(usableProvider)} clients={clients.data ?? []} /> : null}
      {rows.length > 1 ? <p className="text-center text-xs text-muted-foreground">拖动左侧把手调整顺序。价格相同时，排在前面的供应商优先。</p> : null}

      <AlertDialog open={removing != null} onOpenChange={(o) => (o ? null : setRemoving(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除供应商 {removing?.name}？</AlertDialogTitle>
            <AlertDialogDescription>
              Agent 将不再能用它的工具。保存在本机的 Key、环境变量和请求头也会一起删除，环境变量里的 Key 不受影响。这一步不能撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && remove(removing)}>
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function ProviderCard({
  p,
  balance,
  spentUsd,
  test,
  testing,
  loadingBalance,
  enabling,
  onEnable,
  onEdit,
  onTest,
  onBalance,
  onCopy,
  onRemove,
  onQuickFix,
}: {
  p: ProviderStatus
  balance?: Balance
  spentUsd?: number
  test?: TestResult
  testing: boolean
  loadingBalance: boolean
  enabling: boolean
  onEnable: (on: boolean) => void
  onEdit: (focus?: EditFocus) => void
  onTest: () => void
  onBalance: () => void
  onCopy: () => void
  onRemove: () => void
  onQuickFix: (fix: "free" | "paid") => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: p.id })
  const site = websiteOf(p)
  const noKey = missingKey(p)
  const issue = providerIssue(p)

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid={`provider-card-${p.id}`}
      aria-label={p.name}
      className={cn(
        "group relative flex cursor-pointer items-center gap-4 rounded-2xl border bg-card px-4 py-4 shadow-xs transition-[box-shadow,border-color] hover:border-blue-300 hover:shadow-md dark:hover:border-blue-500/50",
        isDragging && "z-10 cursor-grabbing shadow-lg",
        !p.enabled && "bg-muted/40",
      )}
      onClick={(e) => {
        if (!isFromControl(e)) onEdit()
      }}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`拖动排序 ${p.name}`}
        className="flex h-10 w-6 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:text-foreground active:cursor-grabbing"
      >
        <GripVerticalIcon className="size-5" />
      </button>

      <ProviderIcon kind={p.kind} name={p.name} className={cn(!p.enabled && "opacity-60")} />

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-base font-semibold">{p.name}</span>
          <IssueBadge p={p} issue={issue} onEdit={onEdit} onQuickFix={onQuickFix} />
          {issue == null && p.enabled && !p.error ? (
            <Badge className="border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">已启用</Badge>
          ) : null}
          {!p.enabled ? <Badge variant="outline">已关闭</Badge> : null}
          {p.paidAllowed && issue !== "paid" ? (
            <Badge variant="outline" className="font-normal">
              付费 ≤ {usd(p.maxCostPerCallUsd)}/次
            </Badge>
          ) : null}
          {test?.supported ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant={TEST_STATUS_INFO[test.status]?.variant ?? "outline"} className="font-normal">
                  {TEST_STATUS_INFO[test.status]?.label ?? test.status}
                </Badge>
              </TooltipTrigger>
              <TooltipContent>{test.message}</TooltipContent>
            </Tooltip>
          ) : null}
          {p.error ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="destructive">配置有误</Badge>
              </TooltipTrigger>
              <TooltipContent>{p.error}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center gap-2 text-sm">
          {site ? (
            <a href={site} target="_blank" rel="noreferrer" className="truncate text-blue-500 hover:underline">
              {site}
            </a>
          ) : (
            <span className="truncate text-muted-foreground">{PRESET_INFO[p.kind]?.label ?? p.kind}</span>
          )}
          {p.notes ? <span className="truncate text-muted-foreground">· {p.notes}</span> : null}
        </div>
      </div>

      {p.canBalance ? (
        <BalanceBlock p={p} balance={balance} spentUsd={spentUsd} loading={loadingBalance} noKey={noKey} onRefresh={onBalance} />
      ) : null}

      <div
        className="flex items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100"
        data-testid={`provider-actions-${p.id}`}
      >
        <IconAction label="编辑" aria={`编辑 ${p.name}`} onClick={() => onEdit()}>
          <PencilIcon />
        </IconAction>
        <IconAction label={p.canTest ? "测试连接（免费）" : "不支持连接测试"} aria={`测试 ${p.name}`} onClick={onTest} disabled={!p.canTest || testing}>
          {testing ? <Spinner /> : <PlayIcon />}
        </IconAction>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`${p.name} 更多操作`}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onCopy}>
              <CopyIcon />
              复制供应商
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onRemove}>
              <Trash2Icon />
              删除供应商
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Always visible: every provider has its own switch, and several can be on at once. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex items-center pl-1" data-testid={`provider-switch-${p.id}`}>
            <Switch checked={p.enabled} onCheckedChange={onEnable} disabled={enabling} aria-label={`${p.enabled ? "关闭" : "启用"} ${p.name}`} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{p.enabled ? "已启用，点击关闭（其他供应商不受影响）" : "已关闭，点击启用（可同时开多家）"}</TooltipContent>
      </Tooltip>
    </li>
  )
}

const AMBER_BADGE = "cursor-pointer border-transparent bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-300"

/** The one thing keeping a provider from being called, as a badge that fixes it (see providerIssue). */
function IssueBadge({
  p,
  issue,
  onEdit,
  onQuickFix,
}: {
  p: ProviderStatus
  issue: ReturnType<typeof providerIssue>
  onEdit: (focus?: EditFocus) => void
  onQuickFix: (fix: "free" | "paid") => void
}) {
  if (issue === "key")
    return (
      <Badge asChild variant="destructive" className="cursor-pointer">
        <button type="button" onClick={() => onEdit("key")} aria-label={`给 ${p.name} 填 Key`}>
          缺 Key，去填写
        </button>
      </Badge>
    )
  if (issue === "price")
    return (
      <Badge asChild className={AMBER_BADGE}>
        <button type="button" onClick={() => onEdit("billing")} title="MCP 服务没有公布单价，付费调用会被一律拦截">
          付费但无单价，不会调用
        </button>
      </Badge>
    )
  if (issue !== "billing" && issue !== "paid") return null
  const billing = issue === "billing"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Badge asChild className={AMBER_BADGE}>
          <button type="button" aria-label={billing ? `${p.name} 需确认计费` : `${p.name} 未开付费`}>
            {billing ? "需确认计费才能调用" : "未开付费，点此开启"}
          </button>
        </Badge>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal whitespace-normal text-muted-foreground">
          {billing ? "不知道这个服务收不收费，为防扣费，它的工具暂时都不会被调用。" : `${p.name} 的工具按次付费，没开付费前一个也调不了。`}
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onQuickFix(billing ? "free" : "paid")}>
          <CircleCheckIcon />
          {billing ? "它是免费的 / 用自带额度" : `开启付费，每次最多 $${QUICK_PAID_CAP_USD}`}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onEdit(billing ? "billing" : "paid")}>
          <SettingsIcon />
          {billing ? "打开设置选择计费方式" : "打开设置自定上限"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const STRATEGY_PHRASE: Record<string, string> = {
  "free-first": "自动免费优先",
  "free-only": "只用免费工具",
  "lowest-cost": "自动选最便宜的",
  manual: "按拖动顺序依次尝试",
}

/** One line above the list: how many providers are on at once, and that every connected client shares them. */
export function poolSummaryText(enabled: number, clientNames: string[], strategy?: string): string {
  const how = STRATEGY_PHRASE[strategy ?? "free-first"] ?? STRATEGY_PHRASE["free-first"]
  if (enabled === 0) return "供应商都已关闭 · 打开卡片右侧的开关即可启用，可同时开多家"
  if (enabled === 1) return `已开启 1 家 · 可同时添加并开启多家，${how}${strategy == null || strategy === "free-first" ? "调度" : ""}`
  const shared = clientNames.length ? `${clientNames.join(" / ")} 共享` : "接入的客户端共享这些工具"
  return `已同时开启 ${enabled} 家 · ${shared}，${how}`
}

function PoolSummary({ rows, clients, strategy }: { rows: ProviderStatus[]; clients: ClientStatus[]; strategy?: string }) {
  const names = clients.filter((c) => c.installed === true).map((c) => c.label)
  return (
    <p className="-mb-1 px-1 text-xs text-muted-foreground" data-testid="pool-summary">
      {poolSummaryText(rows.filter((p) => p.enabled).length, names, strategy)}
    </p>
  )
}

/**
 * The last step: once a provider works and a client is connected, say what to do next.
 * With working providers but no client yet, point at the capsules in the top bar.
 */
function ClosingHint({ usable, clients }: { usable: ProviderStatus[]; clients: ClientStatus[] }) {
  if (!usable.length) return null
  const installed = clients.filter((c) => c.installed === true).map((c) => c.label)
  const detected = clients.filter((c) => c.installed === false && c.configDirExists).map((c) => c.label)
  if (!installed.length && !detected.length) return null
  const names = installed.join(" / ")
  return (
    <p
      role="status"
      data-testid="closing-hint"
      className={cn(
        "flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm",
        installed.length ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300" : "bg-blue-500/10 text-blue-800 dark:text-blue-300",
      )}
    >
      <CircleCheckIcon className="size-4 shrink-0" />
      {installed.length
        ? `已接入 ${names}，重启 ${names} 后直接让它搜工具或调用 API 即可。`
        : `还差一步：点顶部的 ${detected.join(" / ")} 一键接入，Agent 就能用这些工具。`}
    </p>
  )
}

function IconAction({
  label,
  aria,
  onClick,
  disabled,
  children,
}: {
  label: string
  aria: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          <Button size="icon-sm" variant="ghost" aria-label={aria} onClick={onClick} disabled={disabled}>
            {children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** CC Switch's usage block: 「刚刚」 + refresh on top, 已用 / 剩余 below. */
function BalanceBlock({
  p,
  balance,
  spentUsd,
  loading,
  noKey,
  onRefresh,
}: {
  p: ProviderStatus
  balance?: Balance
  spentUsd?: number
  loading: boolean
  noKey: boolean
  onRefresh: () => void
}) {
  if (noKey) return <span className="text-xs text-muted-foreground">填 Key 后可查余额</span>
  return (
    <div className="flex flex-col items-end gap-1 text-sm tabular-nums" data-testid={`balance-${p.id}`}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {balance ? (
          <span className="flex items-center gap-1">
            <ClockIcon className="size-3" />
            {when(balance.at)}
          </span>
        ) : null}
        <Button size="icon-xs" variant="ghost" onClick={onRefresh} disabled={loading} aria-label={`刷新 ${p.name} 余额`}>
          {loading ? <Spinner /> : <RefreshCwIcon />}
        </Button>
      </div>
      <div className="flex items-baseline gap-1.5 whitespace-nowrap">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="text-muted-foreground">
              已用：<span className="text-foreground">{(spentUsd ?? 0).toFixed(2)}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent>本月经 Every Free API 调用花掉的金额</TooltipContent>
        </Tooltip>
        {balance?.error ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-muted-foreground">
                剩余：<span className="text-destructive">读取失败</span>
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-80">{balance.error}</TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-muted-foreground">
            剩余：
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
              {balance ? (balance.usd == null ? "未知" : balance.usd.toFixed(2)) : "—"}
            </span>
          </span>
        )}
        <span className="text-muted-foreground">USD</span>
      </div>
    </div>
  )
}

/** No providers yet: a large card per platform that goes straight to key entry, plus 「添加其他」, which opens the 其他供应商 form. */
function EmptyState({ onAdd }: { onAdd: (preset?: string) => void }) {
  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col items-center gap-6 py-8 text-center">
      <div className="space-y-2">
        <h2 className="text-xl font-semibold">还没有添加任何工具供应商</h2>
        <p className="text-sm text-muted-foreground">选一个平台，填上 API Key 就能用。可以同时添加多家，一起开着用。</p>
      </div>
      <div className="grid w-full grid-cols-2 gap-4 md:grid-cols-5">
        {PLATFORM_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            aria-label={PRESET_INFO[k].label}
            onClick={() => onAdd(k)}
            className="flex flex-col items-center gap-3 rounded-2xl border bg-card px-4 py-6 shadow-xs transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md"
          >
            <ProviderIcon kind={k} name={PRESET_INFO[k].label} />
            <span className="font-semibold">{PRESET_INFO[k].label}</span>
            <span className="text-xs text-blue-500">填 API Key</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => onAdd("mcp")}
          className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-4 py-6 text-muted-foreground transition hover:border-orange-400 hover:text-foreground"
        >
          <span className="flex size-10 items-center justify-center rounded-full bg-orange-500 text-white">
            <PlusIcon className="size-5" />
          </span>
          <span className="font-semibold">添加其他</span>
          <span className="text-xs">填地址和 Key</span>
        </button>
      </div>
      <ImportMcpDialog>
        <Button variant="link" className="text-muted-foreground">
          <DownloadIcon />
          从 Claude Code / Codex / Pi 导入已有 MCP
        </Button>
      </ImportMcpDialog>
    </section>
  )
}
