import { useMemo } from "react"
import { Bar, BarChart, CartesianGrid, XAxis } from "recharts"

import { BudgetForm } from "@/components/budget-form"
import { Page, QueryState, ReloadButton } from "@/components/page"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { NumberTicker } from "@/components/ui/number-ticker"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useCli } from "@/hooks/use-cli"
import { api, usd, type CallLog } from "@/lib/api"
import { WINDOW_LABEL } from "@/lib/labels"

const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  ok: { label: "成功", variant: "secondary" },
  error: { label: "失败", variant: "destructive" },
  blocked: { label: "已拦截", variant: "outline" },
}

const chartConfig = {
  calls: { label: "调用次数", color: "var(--chart-2)" },
  blocked: { label: "被拦截", color: "var(--chart-4)" },
} satisfies ChartConfig

/** Calls per day (local date), oldest first. */
export function callsPerDay(logs: CallLog[]) {
  const by = new Map<string, { day: string; calls: number; blocked: number; cost: number }>()
  for (const l of logs) {
    const d = new Date(l.ts)
    const day = `${d.getMonth() + 1}/${d.getDate()}`
    const row = by.get(day) ?? { day, calls: 0, blocked: 0, cost: 0 }
    if (l.status === "blocked") row.blocked++
    else row.calls++
    row.cost += l.cost_usd ?? 0
    by.set(day, row)
  }
  return [...by.values()].reverse()
}

export function LogsPage() {
  const logs = useCli(["logs"], () => api.logs(200))
  const budget = useCli(["budget"], api.budget)
  const b = budget.data
  const perDay = useMemo(() => callsPerDay(logs.data ?? []), [logs.data])
  const reload = () => {
    void logs.reload()
    void budget.reload()
  }
  const pct = b?.maxTotalUsd ? Math.min(100, (b.spentUsd / b.maxTotalUsd) * 100) : 0

  return (
    <Page
      title="日志与花费"
      description="每次工具调用的记录、本周期花费和全局预算上限。参数已脱敏，这里不显示。"
      actions={<ReloadButton onClick={reload} loading={logs.loading || budget.loading} />}
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>本周期花费（{b ? WINDOW_LABEL[b.window] : "…"}）</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              $<NumberTicker value={b?.spentUsd ?? 0} decimalPlaces={2} />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <Progress value={pct} aria-label="预算使用比例" />
            <div className="flex justify-between">
              <span>上限 {b?.maxTotalUsd == null ? "不限" : `$${b.maxTotalUsd}`}</span>
              <span>剩余 {b?.remainingUsd == null ? "不限" : `$${b.remainingUsd.toFixed(2)}`}</span>
            </div>
            <div>单次上限 {b?.maxPerCallUsd == null ? "不限" : `$${b.maxPerCallUsd}`}</div>
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardDescription>每日调用</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={chartConfig} className="h-36 w-full">
              <BarChart data={perDay} accessibilityLayer>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" tickLine={false} axisLine={false} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="calls" stackId="a" fill="var(--color-calls)" radius={[0, 0, 4, 4]} />
                <Bar dataKey="blocked" stackId="a" fill="var(--color-blocked)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>预算上限</CardTitle>
          <CardDescription>未知价格的付费调用总会被拦下，和这里的设置无关。</CardDescription>
        </CardHeader>
        <CardContent>
          <BudgetForm budget={b} onSaved={budget.reload} />
        </CardContent>
      </Card>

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
                {(logs.data ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                      还没有调用记录
                    </TableCell>
                  </TableRow>
                ) : null}
                {(logs.data ?? []).map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs whitespace-nowrap tabular-nums">
                      {new Date(l.ts).toLocaleString("zh-CN", { hour12: false })}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {l.provider}/{l.tool}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS[l.status]?.variant ?? "outline"}>{STATUS[l.status]?.label ?? l.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {l.cost_usd == null ? "未知" : l.cost_usd === 0 ? "$0" : usd(l.cost_usd)}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {l.duration_ms == null ? "–" : `${l.duration_ms} ms`}
                    </TableCell>
                    <TableCell className="max-w-sm truncate text-xs text-muted-foreground" title={l.reason ?? undefined}>
                      {l.reason ?? ""}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </Card>
      </QueryState>
    </Page>
  )
}
