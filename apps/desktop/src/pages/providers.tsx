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
import { useTranslation } from "react-i18next"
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
import i18n from "@/i18n"
import { api, usd, type ClientStatus, type ProviderStatus, type TestResult } from "@/lib/api"
import { formatDecimal2, formatTime, formatUsd } from "@/lib/format"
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

/** The paid-call cap the "paid calls off" quick action sets. */
export const QUICK_PAID_CAP_USD = 0.05

function when(d: Date): string {
  const s = Math.round((Date.now() - d.getTime()) / 1000)
  if (s < 60) return i18n.t("common.justNow")
  if (s < 3600) return i18n.t("common.minutesAgo", { count: Math.round(s / 60) })
  return formatTime(d)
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
  const { t } = useTranslation()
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
      toast.success(t("providers.order.saved"), { description: t("providers.order.hint") })
    } catch (err) {
      toast.error(t("providers.order.failed"), { description: errorText(err) })
    } finally {
      setDragged(null)
    }
  }

  async function setEnabled(p: ProviderStatus, on: boolean) {
    setEnabling((s) => new Set(s).add(p.id))
    try {
      await api.setEnabled(p.id, on)
      toast.success(on ? t("providers.toast.enabled", { name: p.name }) : t("providers.toast.disabled", { name: p.name }), {
        description: on ? undefined : t("providers.toast.disabledHint"),
      })
      await qc.invalidateQueries({ queryKey: ["providers"] })
    } catch (e) {
      toast.error(t("common.actionFailed"), { description: errorText(e) })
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
      toast.success(fix === "free" ? t("providers.toast.markedFree", { name: p.name }) : t("providers.toast.paidAllowed", { name: p.name }), {
        description: fix === "free" ? t("providers.toast.markedFreeHint") : t("providers.toast.paidAllowedHint", { cap: formatUsd(QUICK_PAID_CAP_USD) }),
      })
      await qc.invalidateQueries({ queryKey: ["providers"] })
    } catch (e) {
      toast.error(t("common.actionFailed"), { description: errorText(e) })
    }
  }

  async function remove(p: ProviderStatus) {
    try {
      const r = await api.removeProvider(p.id)
      toast.success(t("providers.toast.removed", { name: p.name }), { description: r.secretsDeleted ? t("providers.toast.removedSecrets") : undefined })
      forgetProvider(p.id)
      await qc.invalidateQueries({ queryKey: ["providers"] })
    } catch (e) {
      toast.error(t("providers.toast.removeFailed"), { description: errorText(e) })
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
                <ul className="flex flex-col gap-3" aria-label={t("providers.listAria")}>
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
      {rows.length > 1 ? <p className="text-center text-xs text-muted-foreground">{t("providers.order.dragHint")}</p> : null}

      <AlertDialog open={removing != null} onOpenChange={(o) => (o ? null : setRemoving(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("providers.remove.title", { name: removing?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("providers.remove.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && remove(removing)}>
              {t("common.delete")}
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
  const { t } = useTranslation()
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
        aria-label={t("providers.card.drag", { name: p.name })}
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
            <Badge className="border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">{t("providers.card.enabled")}</Badge>
          ) : null}
          {!p.enabled ? <Badge variant="outline">{t("providers.card.disabled")}</Badge> : null}
          {p.paidAllowed && issue !== "paid" ? (
            <Badge variant="outline" className="font-normal">
              {t("providers.card.paidCap", { cap: usd(p.maxCostPerCallUsd) })}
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
                <Badge variant="destructive">{t("providers.card.configError")}</Badge>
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
        <IconAction label={t("providers.card.edit")} aria={t("editor.editTitle", { name: p.name })} onClick={() => onEdit()}>
          <PencilIcon />
        </IconAction>
        <IconAction
          label={p.canTest ? t("providers.card.test") : t("providers.card.noTest")}
          aria={t("providers.card.testAria", { name: p.name })} onClick={onTest} disabled={!p.canTest || testing}>
          {testing ? <Spinner /> : <PlayIcon />}
        </IconAction>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={t("providers.card.more", { name: p.name })}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onCopy}>
              <CopyIcon />
              {t("providers.card.copy")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onRemove}>
              <Trash2Icon />
              {t("providers.card.remove")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Always visible: every provider has its own switch, and several can be on at once. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex items-center pl-1" data-testid={`provider-switch-${p.id}`}>
            <Switch checked={p.enabled} onCheckedChange={onEnable} disabled={enabling} aria-label={t(p.enabled ? "providers.card.switchOff" : "providers.card.switchOn", { name: p.name })} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{p.enabled ? t("providers.card.switchOffTip") : t("providers.card.switchOnTip")}</TooltipContent>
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
  const { t } = useTranslation()
  if (issue === "key")
    return (
      <Badge asChild variant="destructive" className="cursor-pointer">
        <button type="button" onClick={() => onEdit("key")} aria-label={t("providers.issue.keyAria", { name: p.name })}>
          {t("providers.issue.key")}
        </button>
      </Badge>
    )
  if (issue === "price")
    return (
      <Badge asChild className={AMBER_BADGE}>
        <button type="button" onClick={() => onEdit("billing")} title={t("providers.issue.priceTip")}>
          {t("providers.issue.price")}
        </button>
      </Badge>
    )
  if (issue !== "billing" && issue !== "paid") return null
  const billing = issue === "billing"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Badge asChild className={AMBER_BADGE}>
          <button type="button" aria-label={t(billing ? "providers.issue.billingAria" : "providers.issue.paidAria", { name: p.name })}>
            {billing ? t("providers.issue.billing") : t("providers.issue.paid")}
          </button>
        </Badge>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal whitespace-normal text-muted-foreground">
          {billing ? t("providers.issue.billingExplain") : t("providers.issue.paidExplain", { name: p.name })}
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onQuickFix(billing ? "free" : "paid")}>
          <CircleCheckIcon />
          {billing ? t("providers.issue.markFree") : t("providers.issue.allowPaid", { cap: formatUsd(QUICK_PAID_CAP_USD) })}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onEdit(billing ? "billing" : "paid")}>
          <SettingsIcon />
          {billing ? t("providers.issue.openBilling") : t("providers.issue.openCap")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const STRATEGIES = ["free-first", "free-only", "lowest-cost", "manual"]

/** One line above the list: how many providers are on at once, and that every connected client shares them. */
export function poolSummaryText(enabled: number, clientNames: string[], strategy?: string): string {
  const s = STRATEGIES.includes(strategy ?? "") ? strategy! : "free-first"
  if (enabled === 0) return i18n.t("providers.pool.none")
  if (enabled === 1) return i18n.t("providers.pool.one", { how: i18n.t(`providers.pool.howOne.${s}`) })
  const shared = clientNames.length ? i18n.t("providers.pool.sharedBy", { names: clientNames.join(" / ") }) : i18n.t("providers.pool.sharedAll")
  return i18n.t("providers.pool.many", { count: enabled, shared, how: i18n.t(`providers.pool.how.${s}`) })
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
  const { t } = useTranslation()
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
        ? t("providers.closing.connected", { names })
        : t("providers.closing.detected", { names: detected.join(" / ") })}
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

/** CC Switch's usage block: "just now" + refresh on top, used / remaining below. */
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
  const { t } = useTranslation()
  if (noKey) return <span className="text-xs text-muted-foreground">{t("providers.balance.needsKey")}</span>
  return (
    <div className="flex flex-col items-end gap-1 text-sm tabular-nums" data-testid={`balance-${p.id}`}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {balance ? (
          <span className="flex items-center gap-1">
            <ClockIcon className="size-3" />
            {when(balance.at)}
          </span>
        ) : null}
        <Button size="icon-xs" variant="ghost" onClick={onRefresh} disabled={loading} aria-label={t("providers.balance.refresh", { name: p.name })}>
          {loading ? <Spinner /> : <RefreshCwIcon />}
        </Button>
      </div>
      <div className="flex items-baseline gap-1.5 whitespace-nowrap">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="text-muted-foreground">
              {t("providers.balance.used")}<span className="text-foreground">{formatDecimal2(spentUsd ?? 0)}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent>{t("providers.balance.usedTip")}</TooltipContent>
        </Tooltip>
        {balance?.error ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-muted-foreground">
                {t("providers.balance.left")}<span className="text-destructive">{t("common.loadFailed")}</span>
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-80">{balance.error}</TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-muted-foreground">
            {t("providers.balance.left")}
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
              {balance ? (balance.usd == null ? t("common.unknown") : formatDecimal2(balance.usd)) : "—"}
            </span>
          </span>
        )}
        <span className="text-muted-foreground">USD</span>
      </div>
    </div>
  )
}

/** No providers yet: a large card per platform that goes straight to key entry, plus "Add other", which opens the custom provider form. */
function EmptyState({ onAdd }: { onAdd: (preset?: string) => void }) {
  const { t } = useTranslation()
  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col items-center gap-6 py-8 text-center">
      <div className="space-y-2">
        <h2 className="text-xl font-semibold">{t("providers.empty.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("providers.empty.description")}</p>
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
            <span className="text-xs text-blue-500">{t("providers.empty.enterKey")}</span>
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
          <span className="font-semibold">{t("providers.empty.other")}</span>
          <span className="text-xs">{t("providers.empty.otherHint")}</span>
        </button>
      </div>
      <ImportMcpDialog>
        <Button variant="link" className="text-muted-foreground">
          <DownloadIcon />
          {t("providers.empty.import")}
        </Button>
      </ImportMcpDialog>
    </section>
  )
}
