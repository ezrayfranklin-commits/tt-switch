import { useState, type FormEvent } from "react"
import { RouteIcon, SearchIcon, SparklesIcon } from "lucide-react"

import { Page, QueryState, ReloadButton } from "@/components/page"
import { Badge } from "@/components/ui/badge"
import { BorderBeam } from "@/components/ui/border-beam"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useCli } from "@/hooks/use-cli"
import { api, usd, type RouteResult, type SearchResult, type Strategy } from "@/lib/api"
import { BILLING_INFO, STATUS_VARIANT, STRATEGY_INFO } from "@/lib/labels"

export function ToolSearch({ initialQuery = "" }: { initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery)
  const [submitted, setSubmitted] = useState(initialQuery.trim())
  const q = useCli(["search", submitted], () => api.search(submitted), { enabled: submitted !== "" })
  const result: SearchResult | null = submitted ? q.data : null
  const { error, loading } = q

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next = query.trim()
    if (next === submitted) void q.reload()
    else setSubmitted(next)
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} className="flex gap-2">
        <InputGroup className="max-w-xl">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="搜索工具"
            placeholder="按任务搜索，例如 weather、image、reddit"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </InputGroup>
        <Button type="submit" disabled={loading || !query.trim()}>
          {loading ? <Spinner /> : <SearchIcon />}
          搜索
        </Button>
      </form>
      <QueryState loading={false} error={error} hasData>
        {result == null ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchIcon />
              </EmptyMedia>
              <EmptyTitle>搜索所有供应商的工具</EmptyTitle>
              <EmptyDescription>和 Agent 用的 search_tools 是同一条代码路径，只读，不产生费用。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>工具</TableHead>
                  <TableHead>供应商</TableHead>
                  <TableHead>计费</TableHead>
                  <TableHead className="text-right">单次价格</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.hits.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-20 text-center text-muted-foreground">
                      没有找到和 “{result.query}” 相关的工具
                    </TableCell>
                  </TableRow>
                ) : null}
                {result.hits.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell className="max-w-md whitespace-normal">
                      <div className="font-medium">{h.title ?? h.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{h.id}</div>
                      {h.description ? <div className="text-xs text-muted-foreground">{h.description}</div> : null}
                    </TableCell>
                    <TableCell>{h.provider}</TableCell>
                    <TableCell>
                      <Badge variant={BILLING_INFO[h.billing]?.variant ?? "outline"}>
                        {BILLING_INFO[h.billing]?.label ?? h.billing}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{usd(h.priceUsd)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {Object.keys(result.errors).length ? (
              <div className="border-t px-4 py-2 text-xs text-destructive">
                {Object.entries(result.errors).map(([p, m]) => (
                  <div key={p}>
                    {p}: {m}
                  </div>
                ))}
              </div>
            ) : null}
          </Card>
        )}
      </QueryState>
    </div>
  )
}

export function RouteView({ route }: { route: RouteResult }) {
  const chosen = route.candidates.find((c) => c.toolId === route.chosen)
  return (
    <div className="space-y-4">
      <Card className="relative overflow-hidden">
        <CardHeader>
          <CardDescription className="flex items-center gap-2">
            <RouteIcon className="size-4" />
            {STRATEGY_INFO[route.strategy]?.label ?? route.strategy} 策略会选
          </CardDescription>
          <CardTitle className="font-mono text-xl" data-testid="chosen">
            {route.chosen ?? "没有可调用的供应商"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {chosen ? (
            <div className="flex flex-wrap gap-2">
              <Badge variant={BILLING_INFO[chosen.billing]?.variant ?? "outline"}>
                {BILLING_INFO[chosen.billing]?.label ?? chosen.billing}
              </Badge>
              {chosen.billing !== "free" && <Badge variant="outline">{usd(chosen.priceUsd)}</Badge>}
              <Badge variant="outline">实现 {chosen.implementation}</Badge>
            </div>
          ) : null}
          <p className="text-muted-foreground">{route.explanation}</p>
          {!route.routable && route.unroutableReason ? (
            <p className="text-destructive">{route.unroutableReason}</p>
          ) : null}
        </CardContent>
        {chosen ? <BorderBeam size={120} duration={8} /> : null}
      </Card>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">顺序</TableHead>
              <TableHead>供应商 / 工具</TableHead>
              <TableHead>计费</TableHead>
              <TableHead className="text-right">单次价格</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>原因</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {route.candidates.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                  当前配置的供应商都不提供这个能力
                </TableCell>
              </TableRow>
            ) : null}
            {route.candidates.map((c) => (
              <TableRow key={`${c.toolId}:${c.implementation}`} data-state={c.toolId === route.chosen ? "selected" : undefined}>
                <TableCell className="tabular-nums">{c.rank ?? "–"}</TableCell>
                <TableCell>
                  <div className="font-medium">{c.provider}</div>
                  <div className="font-mono text-xs text-muted-foreground">{c.tool}</div>
                </TableCell>
                <TableCell>
                  <Badge variant={BILLING_INFO[c.billing]?.variant ?? "outline"}>
                    {BILLING_INFO[c.billing]?.label ?? c.billing}
                  </Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{usd(c.priceUsd)}</TableCell>
                <TableCell>
                  <Badge variant={STATUS_VARIANT[c.status] ?? "outline"}>{route.statusLabels[c.status] ?? c.status}</Badge>
                </TableCell>
                <TableCell className="max-w-sm text-xs whitespace-normal text-muted-foreground">{c.reason}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  )
}

function CapabilityCompare() {
  const caps = useCli(["capabilities"], api.capabilities)
  const [picked, setCapId] = useState<string>("")
  const capId = picked || caps.data?.[0]?.id || ""
  const [strategy, setStrategy] = useState<Strategy | "default">("default")
  const route = useCli(
    ["route", capId, strategy],
    () => api.route(capId, strategy === "default" ? undefined : strategy),
    { enabled: capId !== "" },
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-2">
          <Label>标准能力</Label>
          <Select value={capId} onValueChange={setCapId}>
            <SelectTrigger className="w-72" aria-label="标准能力">
              <SelectValue placeholder="选择能力" />
            </SelectTrigger>
            <SelectContent>
              {(caps.data ?? []).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.title} · {c.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>路由策略</Label>
          <Select value={strategy} onValueChange={(v) => setStrategy(v as Strategy | "default")}>
            <SelectTrigger className="w-48" aria-label="路由策略">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">使用默认策略</SelectItem>
              {(Object.keys(STRATEGY_INFO) as Strategy[]).map((s) => (
                <SelectItem key={s} value={s}>
                  {STRATEGY_INFO[s].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <ReloadButton onClick={route.reload} loading={route.loading} />
      </div>
      <QueryState loading={caps.loading || route.loading} error={caps.error ?? route.error} hasData={route.data != null}>
        {route.data ? (
          <RouteView route={route.data} />
        ) : (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SparklesIcon />
              </EmptyMedia>
              <EmptyTitle>还没有标准能力</EmptyTitle>
            </EmptyHeader>
          </Empty>
        )}
      </QueryState>
    </div>
  )
}

export function ToolsPage({ initialQuery }: { initialQuery?: string }) {
  return (
    <Page title="工具与能力" description="搜索工具，按标准能力比较各供应商的价格，并查看路由策略的选择和理由。只读，不调用工具。">
      <Tabs defaultValue={initialQuery ? "search" : "compare"}>
        <TabsList>
          <TabsTrigger value="compare">能力比价</TabsTrigger>
          <TabsTrigger value="search">工具搜索</TabsTrigger>
        </TabsList>
        <TabsContent value="compare" className="pt-2">
          <CapabilityCompare />
        </TabsContent>
        <TabsContent value="search" className="pt-2">
          <ToolSearch initialQuery={initialQuery} />
        </TabsContent>
      </Tabs>
    </Page>
  )
}
