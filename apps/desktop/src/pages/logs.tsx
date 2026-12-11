import { useMemo, useState } from "react"
import { SearchIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

import { Page, QueryState, ReloadButton } from "@/components/page"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { NumberTicker } from "@/components/ui/number-ticker"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useCli } from "@/hooks/use-cli"
import i18n from "@/i18n"
import { api, usd, type CallLog, type LogsSummary } from "@/lib/api"
import { formatDateTime, formatNumber, formatUsd, formatUsd2 } from "@/lib/format"
import { LOG_FIX, LOG_STATUS, PRICE_SOURCE_LABEL, WINDOW_LABEL, logFixes, logReason } from "@/lib/labels"

const callsConfig = () =>
  ({
    ok: { label: i18n.t("logs.result.ok"), color: "var(--chart-2)" },
    error: { label: i18n.t("logs.result.error"), color: "var(--destructive)" },
    blocked: { label: i18n.t("logs.result.blocked"), color: "var(--chart-4)" },
  }) satisfies ChartConfig

const costConfig = () =>
  ({
    costUsd: { label: i18n.t("logs.chart.costLabel"), color: "var(--chart-1)" },
  }) satisfies ChartConfig

/** Chart rows from `logs summary` (days are UTC dates, like the budget window), oldest first, labelled M/D. */
export function chartRows(byDay: LogsSummary["byDay"]) {
  return byDay.map((d) => {
    const [, m, day] = d.day.split("-")
    return { ...d, day: `${Number(m)}/${Number(day)}` }
  })
}

type StatusFilter = "all" | "ok" | "blocked" | "error"

/** Log rows that match the filter bar. The keyword matches the provider, tool or request ID. */
export function filterLogs(logs: CallLog[], f: { status: StatusFilter; provider: string; keyword: string }) {
  const k = f.keyword.trim().toLowerCase()
  return logs.filter(
    (l) =>
      (f.status === "all" || l.status === f.status) &&
      (f.provider === "all" || l.provider === f.provider) &&
      (!k || `${l.provider}/${l.tool} ${l.request_id ?? ""}`.toLowerCase().includes(k)),
  )
}

/** Blocked and failed calls were never billed; only a successful call without a price is unknown. */
const cost = (l: Pick<CallLog, "status" | "cost_usd">) =>
  l.status !== "ok" ? formatUsd(0) : l.cost_usd == null ? i18n.t("common.unknown") : l.cost_usd === 0 ? formatUsd(0) : usd(l.cost_usd)

export function LogsPage() {
  const { t } = useTranslation()
  const budget = useCli(["budget"], api.budget)
  const win = budget.data?.window ?? "month"
  const summary = useCli(["logs-summary", win], () => api.logsSummary(win), { enabled: budget.data != null })
  const month = useCli(["logs-summary", "month"], () => api.logsSummary("month"))
  const logs = useCli(["logs"], () => api.logs(200))
  const [view, setView] = useState<"calls" | "cost">("calls")
  const [status, setStatus] = useState<StatusFilter>("all")
  const [provider, setProvider] = useState("all")
  const [keyword, setKeyword] = useState("")
  const [open, setOpen] = useState<CallLog | null>(null)

  const b = budget.data
  const s = summary.data
  const rows = useMemo(() => chartRows(month.data?.byDay ?? []), [month.data])
  const shown = useMemo(() => filterLogs(logs.data ?? [], { status, provider, keyword }), [logs.data, status, provider, keyword])
  const providers = useMemo(() => [...new Set((logs.data ?? []).map((l) => l.provider))].sort(), [logs.data])
  const pct = b?.maxTotalUsd ? Math.min(100, (b.spentUsd / b.maxTotalUsd) * 100) : 0
  const topCost = Math.max(...(s?.byProvider ?? []).map((p) => p.costUsd), 0)
  const reload = () => {
    void logs.reload()
    void budget.reload()
    void summary.reload()
    void month.reload()
  }

  return (
    <Page
      title={t("nav.logs.title")}
      description={t("logs.description")}
      actions={<ReloadButton onClick={reload} loading={logs.loading || budget.loading || summary.loading} />}
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>{t("logs.card.spent", { window: b ? WINDOW_LABEL[b.window] : "…" })}</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              $<NumberTicker value={b?.spentUsd ?? 0} decimalPlaces={2} />
            </CardTitle>
            <CardAction>
              <Button asChild variant="link" size="xs" className="h-auto px-0">
                <a href="#settings">{t("logs.card.editBudget")}</a>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <Progress value={pct} aria-label={t("logs.card.budgetUsed")} />
            <div className="flex justify-between">
              <span>{t("logs.card.total", { value: b?.maxTotalUsd == null ? t("budget.noLimit") : formatUsd(b.maxTotalUsd) })}</span>
              <span>{t("logs.card.remaining", { value: b?.remainingUsd == null ? t("budget.noLimit") : formatUsd2(b.remainingUsd) })}</span>
            </div>
            <div>{t("logs.card.perCall", { value: b?.maxPerCallUsd == null ? t("logs.card.perProviderOnly") : formatUsd(b.maxPerCallUsd) })}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>{t("logs.card.calls", { window: b ? WINDOW_LABEL[b.window] : "…" })}</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              <NumberTicker value={s?.totalCalls ?? 0} />
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{t("logs.card.ok", { count: s?.okCalls ?? 0 })}</span>
            <span>{t("logs.card.error", { count: s?.errorCalls ?? 0 })}</span>
            <span>{t("logs.card.blocked", { count: s?.blockedCalls ?? 0 })}</span>
            <span>{t("logs.card.freeShare", { value: s?.totalCalls ? `${Math.round((s.freeCalls / s.totalCalls) * 100)}%` : "–" })}</span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>{t("logs.card.byProvider", { window: b ? WINDOW_LABEL[b.window] : "…" })}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {(s?.byProvider ?? []).length === 0 ? <p className="text-muted-foreground">{t("logs.card.noCalls")}</p> : null}
            {(s?.byProvider ?? []).slice(0, 4).map((p) => (
              <div key={p.provider} className="space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="truncate font-mono">{p.provider}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {p.costUsd ? usd(p.costUsd) : formatUsd(0)} · {t("logs.card.callCount", { count: p.calls })}
                  </span>
                </div>
                <Progress value={topCost ? (p.costUsd / topCost) * 100 : 0} aria-label={t("logs.card.shareAria", { name: p.provider })} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{view === "calls" ? t("logs.chart.titleCalls") : t("logs.chart.titleCost")}</CardTitle>
          <CardDescription>{t("logs.chart.utc")}</CardDescription>
          <CardAction>
            <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => v && setView(v as typeof view)}>
              <ToggleGroupItem value="calls">{t("logs.chart.byCalls")}</ToggleGroupItem>
              <ToggleGroupItem value="cost">{t("logs.chart.byCost")}</ToggleGroupItem>
            </ToggleGroup>
          </CardAction>
        </CardHeader>
        <CardContent>
          {view === "calls" ? (
            <ChartContainer config={callsConfig()} className="h-48 w-full">
              <BarChart data={rows} accessibilityLayer>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Bar dataKey="ok" stackId="a" fill="var(--color-ok)" maxBarSize={40} />
                <Bar dataKey="error" stackId="a" fill="var(--color-error)" maxBarSize={40} />
                <Bar dataKey="blocked" stackId="a" fill="var(--color-blocked)" radius={[4, 4, 0, 0]} maxBarSize={40} />
              </BarChart>
            </ChartContainer>
          ) : (
            <ChartContainer config={costConfig()} className="h-48 w-full">
              <BarChart data={rows} accessibilityLayer>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => formatUsd(v)} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Bar dataKey="costUsd" fill="var(--color-costUsd)" radius={[4, 4, 0, 0]} maxBarSize={40} />
              </BarChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
          <SelectTrigger className="w-36" aria-label={t("logs.filter.statusAria")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("logs.filter.allResults")}</SelectItem>
            <SelectItem value="ok">{t("logs.result.ok")}</SelectItem>
            <SelectItem value="blocked">{t("logs.result.blocked")}</SelectItem>
            <SelectItem value="error">{t("logs.result.error")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={provider} onValueChange={setProvider}>
          <SelectTrigger className="w-44" aria-label={t("tools.browse.filterAria")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("tools.browse.allProviders")}</SelectItem>
            {providers.map((p) => (
              <SelectItem key={p} value={p}>
                {p}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <InputGroup className="max-w-xs min-w-52 flex-1">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={t("logs.filter.placeholder")} aria-label={t("logs.filter.searchAria")} />
        </InputGroup>
        <span className="text-xs text-muted-foreground">
          {t("logs.filter.shown", { shown: shown.length, total: (logs.data ?? []).length })}
        </span>
      </div>

      <QueryState loading={logs.loading} error={logs.error} hasData={logs.data != null}>
        <Card className="py-0">
          <ScrollArea className="h-96">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("logs.col.time")}</TableHead>
                  <TableHead>{t("logs.col.tool")}</TableHead>
                  <TableHead>{t("logs.col.result")}</TableHead>
                  <TableHead className="text-right">{t("logs.col.cost")}</TableHead>
                  <TableHead className="text-right">{t("logs.col.duration")}</TableHead>
                  <TableHead>{t("logs.col.note")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                      {(logs.data ?? []).length ? t("logs.table.noMatch") : t("logs.table.empty")}
                    </TableCell>
                  </TableRow>
                ) : null}
                {shown.map((l) => (
                  <TableRow key={l.id} className="cursor-pointer" onClick={() => setOpen(l)} aria-label={t("logs.table.view", { id: `${l.provider}/${l.tool}` })}>
                    <TableCell className="text-xs whitespace-nowrap tabular-nums">{formatDateTime(l.ts)}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {l.provider}/{l.tool}
                    </TableCell>
                    <TableCell>
                      <Badge variant={LOG_STATUS[l.status]?.variant ?? "outline"}>{LOG_STATUS[l.status]?.label ?? l.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{cost(l)}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{l.duration_ms == null ? "–" : `${formatNumber(l.duration_ms, 0)} ms`}</TableCell>
                    <TableCell className="max-w-sm truncate text-xs text-muted-foreground">{logReason(l)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </Card>
      </QueryState>

      <LogDetailsSheet log={open} onClose={() => setOpen(null)} />
    </Page>
  )
}

function LogDetailsSheet({ log, onClose }: { log: CallLog | null; onClose: () => void }) {
  const { t } = useTranslation()
  const fixes = log ? logFixes(log) : []
  const rows: Array<[string, string, string]> = log
    ? [
        ["time", t("logs.col.time"), formatDateTime(log.ts)],
        ["provider", t("tools.col.provider"), log.provider],
        ["tool", t("logs.col.tool"), log.tool],
        ["cost", t("logs.col.cost"), cost(log)],
        ["source", t("logs.detail.priceSource"), log.cost_source ? (PRICE_SOURCE_LABEL[log.cost_source] ?? log.cost_source) : "–"],
        ["duration", t("logs.col.duration"), log.duration_ms == null ? t("logs.detail.noRequest") : `${formatNumber(log.duration_ms, 0)} ms`],
        ["requestId", t("logs.detail.requestId"), log.request_id ?? "–"],
        [
          "attempt",
          t("logs.detail.retry"),
          log.attempt ? (log.attempt > 1 ? t("logs.detail.attemptN", { n: log.attempt }) : t("logs.detail.attempt1")) : t("logs.detail.direct"),
        ],
      ]
    : []
  return (
    <Sheet open={log != null} onOpenChange={(o) => (o ? null : onClose())}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-lg">
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-2 pr-8">
            {t("logs.detail.title")}
            {log ? <Badge variant={LOG_STATUS[log.status]?.variant ?? "outline"}>{LOG_STATUS[log.status]?.label ?? log.status}</Badge> : null}
          </SheetTitle>
          <SheetDescription className="font-mono text-xs">{log ? `${log.provider}/${log.tool}` : ""}</SheetDescription>
        </SheetHeader>
        {log ? (
          <ScrollArea className="min-h-0 flex-1">
            <div className="space-y-5 p-4">
              <p className="text-sm">{logReason(log)}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
                {rows.map(([id, k, v]) => (
                  <div key={id} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className={id === "requestId" ? "font-mono text-xs break-all" : undefined}>{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground">{t("logs.detail.redacted")}</p>
            </div>
          </ScrollArea>
        ) : null}
        {fixes.length ? (
          <SheetFooter className="border-t">
            {fixes.map((f) => (
              <Button key={f} asChild variant={f === fixes[0] ? "default" : "outline"}>
                <a href={LOG_FIX[f].href} onClick={onClose}>
                  {LOG_FIX[f].label}
                </a>
              </Button>
            ))}
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
