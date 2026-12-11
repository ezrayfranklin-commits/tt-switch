import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { BanIcon, EyeOffIcon, InfoIcon, PlusIcon, RotateCcwIcon, RouteIcon, ScaleIcon, SearchIcon, SparklesIcon, WrenchIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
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
import i18n from "@/i18n"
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
      toast.success(enabled ? i18n.t("tools.toast.on", { id: toolId }) : i18n.t("tools.toast.off", { id: toolId }), {
        description: enabled ? i18n.t("tools.toast.onHint") : i18n.t("tools.toast.offHint"),
        action: undo ? { label: i18n.t("tools.toast.undo"), onClick: () => void toggle(toolId, !enabled, false) } : undefined,
      })
    } catch (err) {
      toast.error(i18n.t("tools.toast.failed"), { description: errorText(err) })
    } finally {
      setPending((p) => p.filter((x) => x !== toolId))
    }
  }
  return { toggle, pending, refresh }
}

function NoProviders() {
  const { t } = useTranslation()
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <WrenchIcon />
        </EmptyMedia>
        <EmptyTitle>{t("tools.noProviders.title")}</EmptyTitle>
        <EmptyDescription>{t("tools.noProviders.description")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <a href="#providers">
            <PlusIcon />
            {t("tools.noProviders.add")}
          </a>
        </Button>
      </EmptyContent>
    </Empty>
  )
}

export function ToolBrowser({ providers, initialQuery = "" }: { providers: ProviderStatus[]; initialQuery?: string }) {
  const { t } = useTranslation()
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
            aria-label={t("tools.browse.searchAria")}
            placeholder={t("tools.browse.placeholder")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (!e.target.value.trim()) setSubmitted("")
            }}
          />
        </InputGroup>
        <Button type="submit" disabled={q.loading || !query.trim()}>
          {q.loading && submitted ? <Spinner /> : <SearchIcon />}
          {t("tools.browse.search")}
        </Button>
        <Select value={provider} onValueChange={setProvider}>
          <SelectTrigger className="w-44" aria-label={t("tools.browse.filterAria")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("tools.browse.allProviders")}</SelectItem>
            {active.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Toggle variant="outline" pressed={freeOnly} onPressedChange={setFreeOnly} aria-label={t("tools.browse.freeOnly")}>
          {t("tools.browse.freeOnly")}
        </Toggle>
        <Toggle variant="outline" pressed={showDisabled} onPressedChange={setShowDisabled} aria-label={t("tools.browse.showOff")}>
          <EyeOffIcon />
          {t("tools.browse.showOff")}
        </Toggle>
      </form>
      <Alert>
        <InfoIcon />
        <AlertDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{t("tools.browse.englishOnly")}</span>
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
                <TableHead className="w-16">{t("tools.col.switch")}</TableHead>
                <TableHead>{t("tools.col.tool")}</TableHead>
                <TableHead>{t("tools.col.provider")}</TableHead>
                <TableHead>{t("tools.col.billing")}</TableHead>
                <TableHead className="text-right">{t("tools.col.price")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center whitespace-normal text-muted-foreground">
                    {submitted
                      ? t(freeOnly ? "tools.browse.noMatchFree" : "tools.browse.noMatch", { query: submitted })
                      : ids.length === 0
                        ? t("tools.browse.allOff")
                        : t("tools.browse.noIndex")}
                  </TableCell>
                </TableRow>
              ) : null}
              {rows.map((r) => (
                <TableRow
                  key={r.id}
                  className="cursor-pointer"
                  tabIndex={0}
                  aria-label={t("tools.browse.view", { id: r.id })}
                  onClick={() => setOpenTool(r.id)}
                  onKeyDown={openOnKey(r.id)}
                  data-state={r.enabled ? undefined : "disabled"}
                >
                  <TableCell onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <Switch
                      checked={r.enabled}
                      disabled={sw.pending.includes(r.id)}
                      onCheckedChange={(on) => void sw.toggle(r.id, on)}
                      aria-label={t("tools.browse.toggle", { id: r.id })}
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
            <div className="border-t px-4 py-2 text-xs text-muted-foreground">{t("tools.browse.hiddenOff", { count: hiddenOff })}</div>
          ) : null}
          {listing && !submitted && listing.remoteOnly.length ? (
            <div className="border-t px-4 py-2 text-xs text-muted-foreground">
              {t("tools.browse.remoteOnly", { names: listing.remoteOnly.map(name).join(t("common.listSep")) })}
            </div>
          ) : null}
          {listing && Object.keys(listing.errors).length ? (
            <div className="border-t px-4 py-2 text-xs text-destructive">
              {t("tools.browse.errors", { names: Object.keys(listing.errors).map(name).join(t("common.listSep")) })}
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
  const { t } = useTranslation()
  const chosen = route.candidates.find((c) => c.toolId === route.chosen)
  const actions = onFix != null || onEnableTool != null
  return (
    <div className="space-y-4">
      <Card className="relative overflow-hidden">
        <CardHeader>
          <CardDescription className="flex items-center gap-2">
            <RouteIcon className="size-4" />
            {t("tools.route.picks", { strategy: STRATEGY_INFO[route.strategy]?.label ?? route.strategy })}
          </CardDescription>
          <CardTitle className="font-mono text-xl" data-testid="chosen">
            {route.chosen ?? t("tools.route.none")}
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
              <TableHead className="w-12">{t("tools.col.rank")}</TableHead>
              <TableHead>{t("tools.col.providerTool")}</TableHead>
              <TableHead>{t("tools.col.billing")}</TableHead>
              <TableHead className="text-right">{t("tools.col.price")}</TableHead>
              <TableHead>{t("tools.col.status")}</TableHead>
              <TableHead>{t("tools.col.note")}</TableHead>
              {actions ? <TableHead className="text-right">{t("tools.col.action")}</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {route.candidates.length === 0 ? (
              <TableRow>
                <TableCell colSpan={actions ? 7 : 6} className="h-20 text-center text-muted-foreground">
                  {t("tools.route.noCandidates")}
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
                          {t("tools.route.reopen")}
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
  const { t } = useTranslation()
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
    const timer = setTimeout(() => setHighlight(null), 6000)
    return () => clearTimeout(timer)
  }, [highlight])

  async function saved(providerId: string) {
    setFix(null)
    await Promise.all([route.reload(), qc.invalidateQueries({ queryKey: ["providers"] }), qc.invalidateQueries({ queryKey: ["budget"] })])
    setHighlight(providerId)
  }

  const cap = caps.data?.find((c) => c.id === capId)
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("tools.compare.intro")}</p>
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 space-y-2">
          <Label>{t("tools.compare.task")}</Label>
          <Select value={capId} onValueChange={setCapId}>
            <SelectTrigger className="w-[26rem] max-w-full" aria-label={t("tools.compare.capAria")}>
              <SelectValue placeholder={t("tools.compare.pick")} />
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
          <Label>{t("tools.compare.strategy")}</Label>
          <Select value={strategy} onValueChange={(v) => setStrategy(v as Strategy | "default")}>
            <SelectTrigger className="w-40" aria-label={t("tools.compare.strategyAria")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">{t("tools.compare.default")}</SelectItem>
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
              <EmptyTitle>{t("tools.compare.empty")}</EmptyTitle>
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
  const { t } = useTranslation()
  const sw = useToolSwitch()
  const [clearing, setClearing] = useState<string | null>(null)
  const ruled = providers.filter((p) => p.toolPolicy && p.toolPolicy.mode !== "all")

  async function clearAll(p: ProviderStatus) {
    setClearing(p.id)
    try {
      await api.clearToolRules(p.id)
      await sw.refresh()
      toast.success(t("tools.disabled.cleared", { name: p.name }))
    } catch (err) {
      toast.error(t("tools.disabled.failed"), { description: errorText(err) })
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
          <EmptyTitle>{t("tools.disabled.emptyTitle")}</EmptyTitle>
          <EmptyDescription>{t("tools.disabled.emptyDescription")}</EmptyDescription>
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
                  ? t("tools.disabled.allowlist", { count: pol.tools.length })
                  : t("tools.disabled.denylist", { count: pol.tools.length })}
              </CardDescription>
              <CardAction>
                <Button size="sm" variant="outline" disabled={clearing === p.id} onClick={() => void clearAll(p)}>
                  {clearing === p.id ? <Spinner /> : <RotateCcwIcon />}
                  {allow ? t("tools.disabled.enableAll") : t("tools.disabled.restoreAll")}
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <Table>
                <TableBody>
                  {pol.tools.map((tool) => {
                    const id = `${p.id}/${tool}`
                    return (
                      <TableRow key={tool}>
                        <TableCell className="font-mono text-xs">{id}</TableCell>
                        <TableCell className="text-right">
                          {allow ? (
                            <Badge variant="secondary">{t("providers.card.enabled")}</Badge>
                          ) : (
                            <Button size="xs" variant="outline" disabled={sw.pending.includes(id)} onClick={() => void sw.toggle(id, true, false)}>
                              {t("tools.disabled.restore")}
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
  const { t } = useTranslation()
  const providers = useCli(["providers"], api.providers)
  const list = providers.data ?? []
  const none = providers.data != null && list.length === 0
  const off = disabledCount(list)
  return (
    <Page title={t("nav.tools.title")} description={t("tools.description")}>
      <Tabs defaultValue="browse">
        <div className="flex items-center justify-between gap-2">
          <TabsList variant="line">
            <TabsTrigger value="browse">{t("tools.tabs.all")}</TabsTrigger>
            <TabsTrigger value="disabled">{t("tools.tabs.off", { count: off })}</TabsTrigger>
          </TabsList>
          <TabsList variant="line" aria-label={t("tools.tabs.compareAria")}>
            <TabsTrigger value="compare" className="text-xs">
              <ScaleIcon />
              {t("tools.tabs.compare")}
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
