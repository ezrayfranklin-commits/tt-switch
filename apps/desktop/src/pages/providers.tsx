// Provider list: one large card per provider, drag handle, hover actions, balance on the right, empty state with
// platform cards. Ported from CC Switch src/components/providers/{ProviderList,ProviderCard,ProviderCardActions,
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
  DownloadIcon,
  GripVerticalIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { ImportMcpDialog } from "@/components/import-mcp-dialog"
import { OnboardingCard } from "@/components/onboarding-card"
import { QueryState } from "@/components/page"
import { ProviderIcon } from "@/components/provider-icon"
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, usd, type ProviderStatus, type TestResult } from "@/lib/api"
import { effectiveBilling, PRESET_INFO, TEST_STATUS_INFO } from "@/lib/labels"
import {
  forgetProvider,
  missingKey,
  queryBalance,
  queryBalancesOnce,
  testProvider,
  useProviderChecks,
  type Balance,
} from "@/lib/provider-checks"
import { PLATFORM_KINDS, websiteOf } from "@/lib/provider-meta"
import { cn } from "@/lib/utils"
import { displayOrder } from "@/pages/settings"

export type EditFocus = "key" | "paid"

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
      {q.data ? <OnboardingCard providers={rows} onAdd={() => onAdd()} /> : null}
      <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
        {rows.length === 0 ? (
          <EmptyState onAdd={onAdd} />
        ) : (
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
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        )}
      </QueryState>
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
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: p.id })
  const site = websiteOf(p)
  const billing = effectiveBilling(p)
  const noKey = missingKey(p)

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
          {noKey ? (
            <Badge asChild variant="destructive" className="cursor-pointer">
              <button type="button" onClick={() => onEdit("key")} aria-label={`给 ${p.name} 填 Key`}>
                缺 Key
              </button>
            </Badge>
          ) : p.enabled ? (
            <Badge className="border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">已启用</Badge>
          ) : null}
          {!p.enabled ? <Badge variant="outline">已关闭</Badge> : null}
          {p.paidAllowed ? (
            <Badge variant="outline" className="font-normal">
              付费 ≤ {usd(p.maxCostPerCallUsd)}/次
            </Badge>
          ) : null}
          {billing === "unknown" ? (
            <Badge asChild variant="secondary" className="cursor-pointer font-normal">
              <button type="button" onClick={() => onEdit("paid")}>
                计费未知
              </button>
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
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="flex items-center px-1">
              <Switch checked={p.enabled} onCheckedChange={onEnable} disabled={enabling} aria-label={`${p.enabled ? "关闭" : "启用"} ${p.name}`} />
            </span>
          </TooltipTrigger>
          <TooltipContent>{p.enabled ? "已启用，点击关闭" : "已关闭，点击启用"}</TooltipContent>
        </Tooltip>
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
    </li>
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
        <p className="text-sm text-muted-foreground">选一个平台，填上 API Key 就能用。请求地址已经预设好。</p>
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
