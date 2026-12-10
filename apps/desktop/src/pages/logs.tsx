import { useMemo, useState } from "react"
import { SearchIcon } from "lucide-react"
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
import { api, usd, type CallLog, type LogsSummary } from "@/lib/api"
import { LOG_FIX, LOG_STATUS, PRICE_SOURCE_LABEL, WINDOW_LABEL, logFixes, logReason } from "@/lib/labels"

const callsConfig = {
  ok: { label: "成功", color: "var(--chart-2)" },
  error: { label: "失败", color: "var(--destructive)" },
  blocked: { label: "已拦截", color: "var(--chart-4)" },
} satisfies ChartConfig

const costConfig = {
  costUsd: { label: "花费（美元）", color: "var(--chart-1)" },
} satisfies ChartConfig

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
  l.status !== "ok" ? "$0" : l.cost_usd == null ? "未知" : l.cost_usd === 0 ? "$0" : usd(l.cost_usd)

export function LogsPage() {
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
      title="日志与花费"
      description="花了多少钱、钱花在哪、哪次调用出了问题。点击任意一行查看详情。"
      actions={<ReloadButton onClick={reload} loading={logs.loading || budget.loading || summary.loading} />}
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>本周期花费（{b ? WINDOW_LABEL[b.window] : "…"}）</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              $<NumberTicker value={b?.spentUsd ?? 0} decimalPlaces={2} />
            </CardTitle>
            <CardAction>
              <Button asChild variant="link" size="xs" className="h-auto px-0">
                <a href="#settings">修改预算</a>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <Progress value={pct} aria-label="预算使用比例" />
            <div className="flex justify-between">
              <span>总预算 {b?.maxTotalUsd == null ? "不限" : `$${b.maxTotalUsd}`}</span>
              <span>剩余 {b?.remainingUsd == null ? "不限" : `$${b.remainingUsd.toFixed(2)}`}</span>
            </div>
            <div>单次上限 {b?.maxPerCallUsd == null ? "只按各供应商自己的上限" : `$${b.maxPerCallUsd}`}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>调用次数（{b ? WINDOW_LABEL[b.window] : "…"}）</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              <NumberTicker value={s?.totalCalls ?? 0} />
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>成功 {s?.okCalls ?? 0}</span>
            <span>失败 {s?.errorCalls ?? 0}</span>
            <span>已拦截 {s?.blockedCalls ?? 0}</span>
            <span>免费占比 {s?.totalCalls ? `${Math.round((s.freeCalls / s.totalCalls) * 100)}%` : "–"}</span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>各供应商花费（{b ? WINDOW_LABEL[b.window] : "…"}）</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {(s?.byProvider ?? []).length === 0 ? <p className="text-muted-foreground">这个周期还没有调用。</p> : null}
            {(s?.byProvider ?? []).slice(0, 4).map((p) => (
              <div key={p.provider} className="space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="truncate font-mono">{p.provider}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {p.costUsd ? usd(p.costUsd) : "$0"} · {p.calls} 次
                  </span>
                </div>
                <Progress value={topCost ? (p.costUsd / topCost) * 100 : 0} aria-label={`${p.provider} 花费占比`} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>本月每日{view === "calls" ? "调用" : "花费"}</CardTitle>
          <CardDescription>按 UTC 日期统计，和预算周期一致。</CardDescription>
          <CardAction>
            <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => v && setView(v as typeof view)}>
              <ToggleGroupItem value="calls">按调用次数</ToggleGroupItem>
              <ToggleGroupItem value="cost">按每日花费（USD）</ToggleGroupItem>
            </ToggleGroup>
          </CardAction>
        </CardHeader>
        <CardContent>
          {view === "calls" ? (
            <ChartContainer config={callsConfig} className="h-48 w-full">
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
            <ChartContainer config={costConfig} className="h-48 w-full">
              <BarChart data={rows} accessibilityLayer>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => `$${v}`} />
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
          <SelectTrigger className="w-32" aria-label="按结果筛选">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部结果</SelectItem>
            <SelectItem value="ok">成功</SelectItem>
            <SelectItem value="blocked">已拦截</SelectItem>
            <SelectItem value="error">失败</SelectItem>
          </SelectContent>
        </Select>
        <Select value={provider} onValueChange={setProvider}>
          <SelectTrigger className="w-44" aria-label="按供应商筛选">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部供应商</SelectItem>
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
          <InputGroupInput value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索工具名或请求 ID" aria-label="搜索日志" />
        </InputGroup>
        <span className="text-xs text-muted-foreground">
          显示 {shown.length} / {(logs.data ?? []).length} 条（最近 200 条）
        </span>
      </div>

      <QueryState loading={logs.loading} error={logs.error} hasData={logs.data != null}>
        <Card className="py-0">
          <ScrollArea className="h-96">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>时间</TableHead>
                  <TableHead>工具</TableHead>
                  <TableHead>结果</TableHead>
                  <TableHead className="text-right">花费</TableHead>
                  <TableHead className="text-right">耗时</TableHead>
                  <TableHead>说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                      {(logs.data ?? []).length ? "没有符合筛选条件的记录" : "还没有调用记录"}
                    </TableCell>
                  </TableRow>
                ) : null}
                {shown.map((l) => (
                  <TableRow key={l.id} className="cursor-pointer" onClick={() => setOpen(l)} aria-label={`查看 ${l.provider}/${l.tool} 的详情`}>
                    <TableCell className="text-xs whitespace-nowrap tabular-nums">{new Date(l.ts).toLocaleString("zh-CN", { hour12: false })}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {l.provider}/{l.tool}
                    </TableCell>
                    <TableCell>
                      <Badge variant={LOG_STATUS[l.status]?.variant ?? "outline"}>{LOG_STATUS[l.status]?.label ?? l.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{cost(l)}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{l.duration_ms == null ? "–" : `${l.duration_ms} ms`}</TableCell>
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
  const fixes = log ? logFixes(log) : []
  const rows: Array<[string, string]> = log
    ? [
        ["时间", new Date(log.ts).toLocaleString("zh-CN", { hour12: false })],
        ["供应商", log.provider],
        ["工具", log.tool],
        ["花费", cost(log)],
        ["价格来源", log.cost_source ? (PRICE_SOURCE_LABEL[log.cost_source] ?? log.cost_source) : "–"],
        ["耗时", log.duration_ms == null ? "没有发出请求" : `${log.duration_ms} ms`],
        ["请求 ID", log.request_id ?? "–"],
        ["重试", log.attempt ? (log.attempt > 1 ? `第 ${log.attempt} 次尝试（前面的供应商没成功，自动换了下一个）` : "第 1 次尝试") : "直接调用，没有自动重试"],
      ]
    : []
  return (
    <Sheet open={log != null} onOpenChange={(o) => (o ? null : onClose())}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-lg">
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-2 pr-8">
            调用详情
            {log ? <Badge variant={LOG_STATUS[log.status]?.variant ?? "outline"}>{LOG_STATUS[log.status]?.label ?? log.status}</Badge> : null}
          </SheetTitle>
          <SheetDescription className="font-mono text-xs">{log ? `${log.provider}/${log.tool}` : ""}</SheetDescription>
        </SheetHeader>
        {log ? (
          <ScrollArea className="min-h-0 flex-1">
            <div className="space-y-5 p-4">
              <p className="text-sm">{logReason(log)}</p>
              <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 text-sm">
                {rows.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className={k === "请求 ID" ? "font-mono text-xs break-all" : undefined}>{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground">调用参数已脱敏保存，这里不显示。</p>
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
