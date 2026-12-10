import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { BanIcon, EyeOffIcon, InfoIcon, PlusIcon, RotateCcwIcon, RouteIcon, ScaleIcon, SearchIcon, SparklesIcon, WrenchIcon } from "lucide-react"
import { toast } from "sonner"

import { Page, QueryState, ReloadButton } from "@/components/page"
import { RouteFixDialog, type RouteFixTarget } from "@/components/route-fix-dialog"
import { ToolDetailsSheet } from "@/components/tool-details-sheet"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { BorderBeam } from "@/components/ui/border-beam"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Toggle } from "@/components/ui/toggle"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, usd, type Billing, type Candidate, type ProviderStatus, type RouteResult, type Strategy } from "@/lib/api"
import {
  BILLING_INFO,
  CANDIDATE_STATUS,
  EXAMPLE_KEYWORDS,
  FIX_LABEL,
  PRICE_SOURCE_LABEL,
  STATUS_VARIANT,
  STRATEGY_INFO,
  candidateFix,
  candidateReason,
  routeSummary,
  type RouteFix,
} from "@/lib/labels"

/** One tool in the browse list, from the local index (`provider tools`) or a search. */
type ToolRow = {
  id: string
  provider: string
  name: string
  title?: string | null
  description?: string
  billing: Billing
  priceUsd: number | null
  priceSource?: string
  enabled: boolean
}

type Listing = { rows: ToolRow[]; errors: Record<string, string>; remoteOnly: string[] }

const toolName = (id: string) => id.slice(id.indexOf("/") + 1)
const providerOf = (id: string) => id.slice(0, id.indexOf("/"))

async function loadIndexed(ids: string[]): Promise<Listing> {
  const settled = await Promise.allSettled(ids.map((id) => api.providerTools(id)))
  const out: Listing = { rows: [], errors: {}, remoteOnly: [] }
  settled.forEach((s, i) => {
    if (s.status === "rejected") return void (out.errors[ids[i]] = errorText(s.reason))
    const r = s.value
    if (r.error) out.errors[r.provider] = r.error
    if (r.source === "remote-search-only") out.remoteOnly.push(r.provider)
    for (const t of r.tools) out.rows.push({ ...t, provider: r.provider })
  })
  return out
}

/** Switch a tool on or off, refresh everything that shows tool state, and offer an undo. */
function useToolSwitch() {
  const qc = useQueryClient()
  const [pending, setPending] = useState<string[]>([])
  const refresh = () =>
    Promise.all(["providers", "provider-tools", "search", "describe", "route"].map((k) => qc.invalidateQueries({ queryKey: [k] })))
  async function toggle(toolId: string, enabled: boolean, undo = true) {
    setPending((p) => [...p, toolId])
    try {
      await api.setToolEnabled(providerOf(toolId), toolName(toolId), enabled)
      await refresh()
      toast.success(enabled ? `已打开 ${toolId}` : `已关闭 ${toolId}`, {
        description: enabled ? "Agent 可以搜到并调用它了。" : "Agent 搜不到它，直接调用也会被拦下。",
        action: undo ? { label: "撤销", onClick: () => void toggle(toolId, !enabled, false) } : undefined,
      })
    } catch (err) {
      toast.error("开关没有保存", { description: errorText(err) })
    } finally {
      setPending((p) => p.filter((x) => x !== toolId))
    }
  }
  return { toggle, pending, refresh }
}

function NoProviders() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <WrenchIcon />
        </EmptyMedia>
        <EmptyTitle>还没有供应商</EmptyTitle>
        <EmptyDescription>添加一个工具平台或 MCP 服务器后，这里会列出它们的工具，并可以逐个开关。</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <a href="#providers">
            <PlusIcon />
            前往添加供应商
          </a>
        </Button>
      </EmptyContent>
    </Empty>
  )
}

export function ToolBrowser({ providers, initialQuery = "" }: { providers: ProviderStatus[]; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery)
  const [submitted, setSubmitted] = useState(initialQuery.trim())
  const [provider, setProvider] = useState("all")
  const [freeOnly, setFreeOnly] = useState(false)
  const [showDisabled, setShowDisabled] = useState(false)
  const [openTool, setOpenTool] = useState<string | null>(null)
  const sw = useToolSwitch()

  const active = providers.filter((p) => p.enabled)
  const ids = provider === "all" ? active.map((p) => p.id) : [provider]
  const indexed = useCli(["provider-tools", ids], () => loadIndexed(ids), { enabled: submitted === "" && ids.length > 0 })
  const searched = useCli(
    ["search", submitted, provider],
    async (): Promise<Listing> => {
      const r = await api.search(submitted, { provider: provider === "all" ? undefined : provider, includeDisabled: true, limit: 30 })
      return { rows: r.hits.map((h) => ({ ...h, enabled: h.enabled !== false })), errors: r.errors, remoteOnly: [] }
    },
    { enabled: submitted !== "" },
  )
  const q = submitted ? searched : indexed
  const listing = q.data
  const rows = (listing?.rows ?? []).filter((r) => (!freeOnly || r.billing === "free") && (showDisabled || r.enabled))
  const hiddenOff = (listing?.rows ?? []).filter((r) => !r.enabled && (!freeOnly || r.billing === "free")).length
  const name = (id: string) => providers.find((p) => p.id === id)?.name ?? id

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next = query.trim()
    if (next === submitted) void q.reload()
    else setSubmitted(next)
  }
  function example(k: string) {
    setQuery(k)
    setSubmitted(k)
  }
  const openOnKey = (id: string) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      setOpenTool(id)
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2">
        <InputGroup className="max-w-md min-w-60 flex-1">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="搜索工具"
            placeholder="英文关键词，例如 reddit、weather"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (!e.target.value.trim()) setSubmitted("")
            }}
          />
        </InputGroup>
        <Button type="submit" disabled={q.loading || !query.trim()}>
          {q.loading && submitted ? <Spinner /> : <SearchIcon />}
          搜索
        </Button>
        <Select value={provider} onValueChange={setProvider}>
          <SelectTrigger className="w-44" aria-label="按供应商筛选">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部供应商</SelectItem>
            {active.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Toggle variant="outline" pressed={freeOnly} onPressedChange={setFreeOnly} aria-label="只看免费">
          只看免费
        </Toggle>
        <Toggle variant="outline" pressed={showDisabled} onPressedChange={setShowDisabled} aria-label="显示已关闭">
          <EyeOffIcon />
          显示已关闭
        </Toggle>
      </form>
      <Alert>
        <InfoIcon />
        <AlertDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>Treg、Monid、o11、ToolRouter 目录目前仅支持英文关键词（如 reddit、weather、scrape）。试试：</span>
          {EXAMPLE_KEYWORDS.map((k) => (
            <Button key={k} type="button" variant="outline" size="xs" onClick={() => example(k)}>
              {k}
            </Button>
          ))}
        </AlertDescription>
      </Alert>

      <QueryState loading={q.loading} error={q.error} hasData={listing != null}>
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">开关</TableHead>
                <TableHead>工具</TableHead>
                <TableHead>供应商</TableHead>
                <TableHead>计费</TableHead>
                <TableHead className="text-right">单次价格</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center whitespace-normal text-muted-foreground">
                    {submitted
                      ? `没有找到和 “${submitted}” 相关的工具${freeOnly ? "（只看免费）" : ""}`
                      : ids.length === 0
                        ? "所有供应商都已停用，到供应商页启用后再来。"
                        : "本地还没有工具索引。输入英文关键词搜索远程目录。"}
                  </TableCell>
                </TableRow>
              ) : null}
              {rows.map((r) => (
                <TableRow
                  key={r.id}
                  className="cursor-pointer"
                  tabIndex={0}
                  aria-label={`查看 ${r.id}`}
                  onClick={() => setOpenTool(r.id)}
                  onKeyDown={openOnKey(r.id)}
                  data-state={r.enabled ? undefined : "disabled"}
                >
                  <TableCell onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <Switch
                      checked={r.enabled}
                      disabled={sw.pending.includes(r.id)}
                      onCheckedChange={(on) => void sw.toggle(r.id, on)}
                      aria-label={`开关 ${r.id}`}
                    />
                  </TableCell>
                  <TableCell className="max-w-md whitespace-normal">
                    <div className={r.enabled ? "font-medium" : "font-medium text-muted-foreground line-through"}>{r.title ?? r.name}</div>
                    <div className="font-mono text-xs text-muted-foreground">{r.id}</div>
                    {r.description ? <div className="line-clamp-2 text-xs text-muted-foreground">{r.description}</div> : null}
                  </TableCell>
                  <TableCell>{name(r.provider)}</TableCell>
                  <TableCell>
                    <Badge variant={BILLING_INFO[r.billing]?.variant ?? "outline"}>{BILLING_INFO[r.billing]?.label ?? r.billing}</Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <div>{usd(r.priceUsd)}</div>
                    {r.priceSource && r.billing !== "free" ? (
                      <div className="text-xs text-muted-foreground">{PRICE_SOURCE_LABEL[r.priceSource] ?? r.priceSource}</div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {listing && (hiddenOff > 0 && !showDisabled) ? (
            <div className="border-t px-4 py-2 text-xs text-muted-foreground">另有 {hiddenOff} 个已关闭的工具没有显示，打开「显示已关闭」可以看到。</div>
          ) : null}
          {listing && !submitted && listing.remoteOnly.length ? (
            <div className="border-t px-4 py-2 text-xs text-muted-foreground">
              {listing.remoteOnly.map(name).join("、")} 的目录在远程，只列出搜索时见过的工具；用上方英文关键词搜索可以看到更多。
            </div>
          ) : null}
          {listing && Object.keys(listing.errors).length ? (
            <div className="border-t px-4 py-2 text-xs text-destructive">
              {Object.keys(listing.errors).map(name).join("、")} 暂时没有返回结果，可能是缺 Key 或网络不通，可到供应商页做连接测试。
            </div>
          ) : null}
        </Card>
      </QueryState>
      <ToolDetailsSheet toolId={openTool} onClose={() => setOpenTool(null)} onToggle={(id, on) => sw.toggle(id, on)} />
    </div>
  )
}

/** Comparison result. `onFix` adds the row-end quick fixes; `highlight` marks a provider that was just changed. */
export function RouteView({
  route,
  onFix,
  onEnableTool,
  highlight,
}: {
  route: RouteResult
  onFix?: (fix: RouteFix, c: Candidate) => void
  onEnableTool?: (c: Candidate) => void
  highlight?: string | null
}) {
  const chosen = route.candidates.find((c) => c.toolId === route.chosen)
  const actions = onFix != null || onEnableTool != null
  return (
    <div className="space-y-4">
      <Card className="relative overflow-hidden">
        <CardHeader>
          <CardDescription className="flex items-center gap-2">
            <RouteIcon className="size-4" />
            「{STRATEGY_INFO[route.strategy]?.label ?? route.strategy}」策略会选
          </CardDescription>
          <CardTitle className="font-mono text-xl" data-testid="chosen">
            {route.chosen ?? "没有可调用的供应商"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {chosen ? (
            <div className="flex flex-wrap gap-2">
              <Badge variant={BILLING_INFO[chosen.billing]?.variant ?? "outline"}>{BILLING_INFO[chosen.billing]?.label ?? chosen.billing}</Badge>
              {chosen.billing !== "free" && <Badge variant="outline">{usd(chosen.priceUsd)}</Badge>}
            </div>
          ) : null}
          <p className={route.routable ? "text-muted-foreground" : "text-destructive"} data-testid="route-summary">
            {routeSummary(route)}
          </p>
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
              <TableHead>说明</TableHead>
              {actions ? <TableHead className="text-right">操作</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {route.candidates.length === 0 ? (
              <TableRow>
                <TableCell colSpan={actions ? 7 : 6} className="h-20 text-center text-muted-foreground">
                  当前配置的供应商都不提供这个能力
                </TableCell>
              </TableRow>
            ) : null}
            {route.candidates.map((c) => {
              const info = CANDIDATE_STATUS[c.status]
              const fix = candidateFix(c)
              const lit = highlight === c.provider
              return (
                <TableRow
                  key={`${c.toolId}:${c.implementation}`}
                  data-state={c.toolId === route.chosen ? "selected" : undefined}
                  data-highlight={lit || undefined}
                  className={lit ? "relative" : undefined}
                >
                  <TableCell className="tabular-nums">{c.rank ?? "–"}</TableCell>
                  <TableCell>
                    <div className="font-medium">{c.provider}</div>
                    <div className="font-mono text-xs text-muted-foreground">{c.tool}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={BILLING_INFO[c.billing]?.variant ?? "outline"}>{BILLING_INFO[c.billing]?.label ?? c.billing}</Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <div>{usd(c.priceUsd)}</div>
                    {c.billing !== "free" ? (
                      <div className="text-xs text-muted-foreground">{PRICE_SOURCE_LABEL[c.priceSource] ?? c.priceSource}</div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[c.status] ?? "outline"} data-testid={`status-${c.provider}`}>
                      {info?.label ?? c.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-xs text-xs whitespace-normal text-muted-foreground">{candidateReason(c, route)}</TableCell>
                  {actions ? (
                    <TableCell className="text-right">
                      {fix && onFix ? (
                        <Button size="xs" variant={fix === "key" ? "default" : "outline"} onClick={() => onFix(fix, c)}>
                          {FIX_LABEL[fix]}
                        </Button>
                      ) : c.status === "disabled_by_user" && onEnableTool ? (
                        <Button size="xs" variant="outline" onClick={() => onEnableTool(c)}>
                          重新打开
                        </Button>
                      ) : null}
                      {lit ? <BorderBeam size={80} duration={4} /> : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  )
}

function CapabilityCompare({ providers }: { providers: ProviderStatus[] }) {
  const caps = useCli(["capabilities"], api.capabilities)
  const budget = useCli(["budget"], api.budget)
  const qc = useQueryClient()
  const [picked, setCapId] = useState<string>("")
  const capId = picked || caps.data?.[0]?.id || ""
  const [strategy, setStrategy] = useState<Strategy | "default">("default")
  const route = useCli(["route", capId, strategy], () => api.route(capId, strategy === "default" ? undefined : strategy), { enabled: capId !== "" })
  const [fix, setFix] = useState<RouteFixTarget | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)
  const sw = useToolSwitch()

  useEffect(() => {
    if (!highlight) return
    const t = setTimeout(() => setHighlight(null), 6000)
    return () => clearTimeout(t)
  }, [highlight])

  async function saved(providerId: string) {
    setFix(null)
    await Promise.all([route.reload(), qc.invalidateQueries({ queryKey: ["providers"] }), qc.invalidateQueries({ queryKey: ["budget"] })])
    setHighlight(providerId)
  }

  const cap = caps.data?.find((c) => c.id === capId)
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">选一件常见的事（比如搜网页），看开着的几家里谁能做、各要多少钱，以及 Agent 调用时会选哪家。</p>
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 space-y-2">
          <Label>要做的事</Label>
          <Select value={capId} onValueChange={setCapId}>
            <SelectTrigger className="w-[26rem] max-w-full" aria-label="标准能力">
              <SelectValue placeholder="选择能力" />
            </SelectTrigger>
            <SelectContent>
              {(caps.data ?? []).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.title}
                  <span className="font-mono text-xs text-muted-foreground">{c.id}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>按哪种策略选</Label>
          <Select value={strategy} onValueChange={(v) => setStrategy(v as Strategy | "default")}>
            <SelectTrigger className="w-40" aria-label="路由策略">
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
      {cap?.description ? <p className="text-sm text-muted-foreground">{cap.description}</p> : null}
      <QueryState loading={caps.loading || route.loading} error={caps.error ?? route.error} hasData={route.data != null}>
        {route.data ? (
          <RouteView
            route={route.data}
            highlight={highlight}
            onFix={(f, c) => setFix({ fix: f, candidate: c, provider: providers.find((p) => p.id === c.provider) ?? null })}
            onEnableTool={async (c) => {
              await sw.toggle(c.toolId, true)
              setHighlight(c.provider)
            }}
          />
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
      <RouteFixDialog target={fix} budget={budget.data} onClose={() => setFix(null)} onSaved={(id) => void saved(id)} />
    </div>
  )
}

/** Tools the user switched off, per provider: denylist entries, or "allowlist" providers where everything else is off. */
export function disabledCount(providers: ProviderStatus[]): number {
  return providers.reduce((n, p) => n + (p.toolPolicy?.mode === "denylist" ? p.toolPolicy.tools.length : p.toolPolicy?.mode === "allowlist" ? 1 : 0), 0)
}

function DisabledTools({ providers }: { providers: ProviderStatus[] }) {
  const sw = useToolSwitch()
  const [clearing, setClearing] = useState<string | null>(null)
  const ruled = providers.filter((p) => p.toolPolicy && p.toolPolicy.mode !== "all")

  async function clearAll(p: ProviderStatus) {
    setClearing(p.id)
    try {
      await api.clearToolRules(p.id)
      await sw.refresh()
      toast.success(`${p.name} 的工具已全部打开`)
    } catch (err) {
      toast.error("没有保存", { description: errorText(err) })
    } finally {
      setClearing(null)
    }
  }

  if (!ruled.length)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BanIcon />
          </EmptyMedia>
          <EmptyTitle>没有关闭的工具</EmptyTitle>
          <EmptyDescription>在「工具浏览与开关」里关掉的工具会出现在这里，可以随时恢复。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )

  return (
    <div className="space-y-4">
      {ruled.map((p) => {
        const pol = p.toolPolicy!
        const allow = pol.mode === "allowlist"
        return (
          <Card key={p.id}>
            <CardHeader>
              <CardTitle>{p.name}</CardTitle>
              <CardDescription>
                {allow
                  ? `白名单模式：只启用下面 ${pol.tools.length} 个工具，其余全部关闭。`
                  : `关闭了 ${pol.tools.length} 个工具，Agent 搜不到，也调不了。`}
              </CardDescription>
              <CardAction>
                <Button size="sm" variant="outline" disabled={clearing === p.id} onClick={() => void clearAll(p)}>
                  {clearing === p.id ? <Spinner /> : <RotateCcwIcon />}
                  {allow ? "恢复为全部启用" : "全部恢复"}
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <Table>
                <TableBody>
                  {pol.tools.map((t) => {
                    const id = `${p.id}/${t}`
                    return (
                      <TableRow key={t}>
                        <TableCell className="font-mono text-xs">{id}</TableCell>
                        <TableCell className="text-right">
                          {allow ? (
                            <Badge variant="secondary">已启用</Badge>
                          ) : (
                            <Button size="xs" variant="outline" disabled={sw.pending.includes(id)} onClick={() => void sw.toggle(id, true, false)}>
                              恢复
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}

export function ToolsPage({ initialQuery }: { initialQuery?: string }) {
  const providers = useCli(["providers"], api.providers)
  const list = providers.data ?? []
  const none = providers.data != null && list.length === 0
  const off = disabledCount(list)
  return (
    <Page title="工具与能力" description="开着的供应商的工具都在这里，关掉的工具 Agent 就看不到。">
      <Tabs defaultValue="browse">
        <div className="flex items-center justify-between gap-2">
          <TabsList variant="line">
            <TabsTrigger value="browse">全部工具</TabsTrigger>
            <TabsTrigger value="disabled">已关闭 ({off})</TabsTrigger>
          </TabsList>
          <TabsList variant="line" aria-label="比价">
            <TabsTrigger value="compare" className="text-xs">
              <ScaleIcon />
              同一件事谁家便宜
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="browse" className="pt-2">
          <QueryState loading={providers.loading} error={providers.error} hasData={providers.data != null}>
            {none ? <NoProviders /> : <ToolBrowser providers={list} initialQuery={initialQuery} />}
          </QueryState>
        </TabsContent>
        <TabsContent value="compare" className="pt-2">
          <CapabilityCompare providers={list} />
        </TabsContent>
        <TabsContent value="disabled" className="pt-2">
          <QueryState loading={providers.loading} error={providers.error} hasData={providers.data != null}>
            {none ? <NoProviders /> : <DisabledTools providers={list} />}
          </QueryState>
        </TabsContent>
      </Tabs>
    </Page>
  )
}
