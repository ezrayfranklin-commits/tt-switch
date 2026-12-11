import { useRef, useState, type ChangeEvent } from "react"
import { ChevronDownIcon, DownloadIcon, GripVerticalIcon, UploadIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { BudgetForm } from "@/components/budget-form"
import { Page, QueryState } from "@/components/page"
import { useTheme } from "@/components/theme-provider"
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
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { errorText, useCli } from "@/hooks/use-cli"
import i18n, { setLanguagePreference, useLanguagePreference } from "@/i18n"
import { LANGUAGES } from "@/i18n/languages"
import { api, type ConfigImportResult, type ProviderStatus, type Strategy } from "@/lib/api"
import { STRATEGY_INFO, exportFileName, importErrorText } from "@/lib/labels"
import { shortPath } from "@/lib/paths"

const ATTEMPTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

/** Saved order first, then providers not in it yet, in the order they were added. Unknown ids are dropped. */
export function displayOrder(saved: string[], providers: Pick<ProviderStatus, "id">[]): string[] {
  const ids = providers.map((p) => p.id)
  return [...saved.filter((id) => ids.includes(id)), ...ids.filter((id) => !saved.includes(id))]
}

/**
 * Strategy only. The provider order is set by dragging cards on the home page; under the manual strategy the form just says so
 * and, when no order is saved yet, writes the current one on save (providers missing from it would not be used).
 */
export function StrategyForm() {
  const { t } = useTranslation()
  const q = useCli(["strategy"], api.strategy)
  const prov = useCli(["providers"], api.providers)
  const [picked, setPicked] = useState<Strategy | null>(null)
  const [saving, setSaving] = useState(false)

  const value = picked ?? q.data?.strategy ?? "free-first"
  const saved = q.data?.providerOrder ?? []
  const order = displayOrder(saved, prov.data ?? [])
  const manual = value === "manual"
  const unsaved = manual ? order.filter((id) => !saved.includes(id)) : []
  const dirty = value !== q.data?.strategy || unsaved.length > 0
  const name = (id: string) => prov.data?.find((p) => p.id === id)?.name ?? id

  async function save() {
    setSaving(true)
    try {
      await api.setStrategy({ strategy: value !== q.data?.strategy ? value : undefined, providerOrder: unsaved.length ? order : undefined })
      toast.success(t("settings.strategy.saved", { strategy: STRATEGY_INFO[value].label }), {
        description: unsaved.length ? t("settings.strategy.order", { order: order.map(name).join(" → ") }) : undefined,
      })
      await q.reload()
      setPicked(null)
    } catch (e) {
      toast.error(t("common.saveFailed"), { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  async function resetOrder() {
    setSaving(true)
    try {
      await api.setStrategy({ providerOrder: [] })
      toast.success(t("settings.strategy.resetDone"))
      await q.reload()
    } catch (e) {
      toast.error(t("common.saveFailed"), { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
      <div className="space-y-4">
        <RadioGroup value={value} onValueChange={(v) => setPicked(v as Strategy)} className="grid gap-2 sm:grid-cols-2">
          {(q.data?.strategies ?? (Object.keys(STRATEGY_INFO) as Strategy[])).map((s) => (
            <FieldLabel key={s} htmlFor={`strategy-${s}`}>
              <Field orientation="horizontal" className="py-0.5">
                <FieldContent>
                  <FieldTitle>
                    {STRATEGY_INFO[s]?.label ?? s}
                    {q.data?.strategy === s ? <Badge variant="secondary">{t("settings.strategy.current")}</Badge> : null}
                  </FieldTitle>
                  <FieldDescription className="text-xs">{STRATEGY_INFO[s]?.description}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={s} id={`strategy-${s}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label={t("settings.strategy.orderAria")} role="note">
          <span className="inline-flex items-center gap-1.5">
            <GripVerticalIcon className="size-3.5" />
            {manual ? t("settings.strategy.manualHint") : t("settings.strategy.orderHint")}
          </span>
          {unsaved.length ? <Badge variant="outline">{t("settings.strategy.willSave", { count: order.length })}</Badge> : null}
          {saved.length ? (
            <Button variant="link" size="xs" className="h-auto px-0" onClick={resetOrder} disabled={saving}>
              {t("settings.strategy.reset")}
            </Button>
          ) : null}
        </div>

        <Button onClick={save} disabled={saving || !dirty}>
          {saving ? <Spinner /> : null}
          {t("settings.strategy.save")}
        </Button>
      </div>
    </QueryState>
  )
}

/** How many providers one call may try. Saves on change. */
function AttemptsField() {
  const { t } = useTranslation()
  const q = useCli(["strategy"], api.strategy)
  const [saving, setSaving] = useState(false)
  const value = q.data?.maxAttempts ?? 3

  async function change(n: number) {
    setSaving(true)
    try {
      await api.setStrategy({ maxAttempts: n })
      toast.success(t("settings.attempts.saved", { count: n }))
      await q.reload()
    } catch (e) {
      toast.error(t("common.saveFailed"), { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3">
        <FieldLabel htmlFor="max-attempts">{t("settings.attempts.label")}</FieldLabel>
        <Select value={String(value)} onValueChange={(v) => change(Number(v))} disabled={saving || !q.data}>
          <SelectTrigger id="max-attempts" className="w-36" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ATTEMPTS.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {t("settings.attempts.option", { count: n })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {saving ? <Spinner /> : null}
      </div>
      <p className="text-xs text-muted-foreground">{t("settings.attempts.hint")}</p>
    </div>
  )
}

function diffLines(r: ConfigImportResult): string[] {
  const d = r.diff
  const list = (ids: string[]) => ids.join(i18n.t("common.listSep"))
  return [
    d.providersAdded.length ? i18n.t("settings.diff.added", { names: list(d.providersAdded) }) : "",
    d.providersRemoved.length ? i18n.t("settings.diff.removed", { names: list(d.providersRemoved) }) : "",
    d.providersChanged.length ? i18n.t("settings.diff.changed", { names: list(d.providersChanged) }) : "",
    d.routingChanged ? i18n.t("settings.diff.routing") : "",
    d.budgetChanged ? i18n.t("settings.diff.budget") : "",
  ].filter(Boolean)
}

/** Export config.json without keys to Downloads; import one with a diff preview (the CLI backs up the current one first). */
export function ConfigTransfer({ onImported }: { onImported: () => void }) {
  const { t } = useTranslation()
  const file = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  const [pending, setPending] = useState<{ name: string; text: string; preview: ConfigImportResult } | null>(null)
  const [importing, setImporting] = useState(false)

  async function exportConfig() {
    setExporting(true)
    try {
      const path = await api.saveConfigExport(exportFileName())
      toast.success(t("settings.config.exported"), { description: t("settings.config.exportedHint", { path: shortPath(path) }) })
    } catch (e) {
      toast.error(t("settings.config.exportFailed"), { description: errorText(e) })
    } finally {
      setExporting(false)
    }
  }

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ""
    if (!f) return
    try {
      const text = await f.text()
      const preview = await api.configImport(text, true)
      if (!preview.changed) {
        toast.info(t("settings.config.same"))
        return
      }
      setPending({ name: f.name, text, preview })
    } catch (err) {
      toast.error(t("settings.config.cantImport"), { description: importErrorText(errorText(err)) })
    }
  }

  async function confirmImport() {
    if (!pending) return
    setImporting(true)
    try {
      const r = await api.configImport(pending.text, false)
      toast.success(t("settings.config.imported"), {
        description: [
          r.backup ? t("settings.config.backedUp", { path: shortPath(r.backup) }) : "",
          r.missingKeys.length ? t("settings.config.missingKeys", { names: r.missingKeys.join(t("common.listSep")) }) : "",
        ]
          .filter(Boolean)
          .join(t("settings.config.sentenceSep")),
      })
      setPending(null)
      onImported()
    } catch (err) {
      toast.error(t("settings.config.importFailed"), { description: importErrorText(errorText(err)) })
    } finally {
      setImporting(false)
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={exportConfig} disabled={exporting}>
          {exporting ? <Spinner /> : <DownloadIcon />}
          {t("settings.config.export")}
        </Button>
        <Button variant="outline" onClick={() => file.current?.click()}>
          <UploadIcon />
          {t("settings.config.import")}
        </Button>
        <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={pick} aria-label={t("settings.config.pickAria")} />
      </div>
      <AlertDialog open={pending != null} onOpenChange={(o) => (o ? null : setPending(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("settings.config.replaceTitle", { name: pending?.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t("settings.config.replaceDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          {pending ? (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {diffLines(pending.preview).map((l) => (
                <li key={l}>{l}</li>
              ))}
              {diffLines(pending.preview).length === 0 ? <li>{t("settings.config.detailsOnly")}</li> : null}
              {pending.preview.missingKeys.length ? (
                <li className="text-muted-foreground">{t("settings.config.needKeys", { names: pending.preview.missingKeys.join(t("common.listSep")) })}</li>
              ) : null}
            </ul>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmImport} disabled={importing}>
              {importing ? <Spinner /> : null}
              {t("settings.config.importAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** UI language: follow the system or pick one. Applies at once and is remembered (localStorage). */
function LanguageField() {
  const { t } = useTranslation()
  const pref = useLanguagePreference()
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
      <FieldLabel htmlFor="ui-language" className="text-sm font-medium">
        {t("settings.language.label")}
      </FieldLabel>
      <Select value={pref} onValueChange={setLanguagePreference}>
        <SelectTrigger id="ui-language" className="w-44" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="system">{t("settings.language.system")}</SelectItem>
          {LANGUAGES.map((l) => (
            <SelectItem key={l.id} value={l.id} lang={l.locale}>
              {l.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function SettingsPage() {
  const { t } = useTranslation()
  const budget = useCli(["budget"], api.budget)
  const strategy = useCli(["strategy"], api.strategy)
  const providers = useCli(["providers"], api.providers)
  const bridge = useCli(["bridge"], api.bridgeInfo)
  const { theme, setTheme } = useTheme()
  const [clearing, setClearing] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const b = budget.data
  const hasLimits = b != null && (b.maxTotalUsd != null || b.maxPerCallUsd != null)

  async function clearLimits() {
    try {
      await api.clearBudget()
      toast.success(t("settings.budget.cleared"), { description: t("settings.budget.clearedHint") })
      await budget.reload()
    } catch (e) {
      toast.error(t("settings.budget.clearFailed"), { description: errorText(e) })
    } finally {
      setClearing(false)
    }
  }

  return (
    <Page title={t("nav.settings.title")} description={t("settings.description")}>
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.strategy.title")}</CardTitle>
          <CardDescription>{t("settings.strategy.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <StrategyForm />
        </CardContent>
      </Card>
      <Card id="budget">
        <CardHeader>
          <CardTitle>{t("settings.budget.title")}</CardTitle>
          <CardDescription>{t("settings.budget.description")}</CardDescription>
          <CardAction>
            <Button variant="ghost" size="sm" onClick={() => setClearing(true)} disabled={!hasLimits}>
              {t("settings.budget.clearAll")}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <BudgetForm budget={b} onSaved={budget.reload} />
        </CardContent>
      </Card>
      <AlertDialog open={clearing} onOpenChange={setClearing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("settings.budget.clearTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("settings.budget.clearDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={clearLimits}>
              {t("settings.budget.clear")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-medium">{t("settings.config.title")}</div>
              <p className="text-xs text-muted-foreground">{t("settings.config.description")}</p>
            </div>
            <ConfigTransfer
              onImported={() => {
                void budget.reload()
                void strategy.reload()
                void providers.reload()
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div className="text-sm font-medium">{t("settings.theme.label")}</div>
            <ToggleGroup type="single" variant="outline" size="sm" value={theme} onValueChange={(v) => v && setTheme(v as typeof theme)}>
              <ToggleGroupItem value="light">{t("settings.theme.light")}</ToggleGroupItem>
              <ToggleGroupItem value="dark">{t("settings.theme.dark")}</ToggleGroupItem>
              <ToggleGroupItem value="system">{t("settings.theme.system")}</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <LanguageField />
        </CardContent>
      </Card>
      <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <Card>
          <CardHeader>
            <CardTitle>{t("settings.advanced.title")}</CardTitle>
            <CardDescription>{t("settings.advanced.description")}</CardDescription>
            <CardAction>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm">
                  {advancedOpen ? t("settings.advanced.collapse") : t("settings.advanced.expand")}
                  <ChevronDownIcon className={advancedOpen ? "rotate-180 transition-transform" : "transition-transform"} />
                </Button>
              </CollapsibleTrigger>
            </CardAction>
          </CardHeader>
          <CollapsibleContent>
            <CardContent className="space-y-5">
              <AttemptsField />
              {bridge.data ? (
                <section className="space-y-2 border-t pt-4" aria-label={t("settings.advanced.diagnostics")}>
                  <div className="text-sm font-medium">{t("settings.advanced.diagnostics")}</div>
                  <p className="text-xs text-muted-foreground">
                    {bridge.data.mode === "standalone" ? t("settings.advanced.standalone") : t("settings.advanced.devMode")}
                  </p>
                  <div className="space-y-1 font-mono text-xs break-all text-muted-foreground">
                    {bridge.data.node ? <div>node: {bridge.data.node}</div> : null}
                    <div>
                      cli: {bridge.data.cli} {bridge.data.cli_exists ? "" : t("settings.advanced.cliMissing")}
                    </div>
                    {bridge.data.stable_binary ? <div>{t("settings.advanced.stableBinary", { path: bridge.data.stable_binary })}</div> : null}
                    <div>TT_SWITCH_HOME: {bridge.data.data_dir ?? t("settings.advanced.default", { path: "~/.tt-switch" })}</div>
                    <div>CLAUDE_CONFIG_DIR: {bridge.data.claude_config_dir ?? t("settings.advanced.default", { path: "~" })}</div>
                    <div>CODEX_HOME: {bridge.data.codex_home ?? t("settings.advanced.default", { path: "~/.codex" })}</div>
                    <div>PI_CODING_AGENT_DIR: {bridge.data.pi_dir ?? t("settings.advanced.default", { path: "~/.pi/agent" })}</div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => api.openDataDir().catch((e) => toast.error(t("settings.advanced.openFailed"), { description: errorText(e) }))}
                  >
                    {t("settings.advanced.openDataDir")}
                  </Button>
                </section>
              ) : null}
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </Page>
  )
}
