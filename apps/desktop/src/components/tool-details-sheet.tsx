import { useState, type FormEvent } from "react"
import { ChevronDownIcon, FlaskConicalIcon, InfoIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { QueryState } from "@/components/page"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { errorText, useCli } from "@/hooks/use-cli"
import i18n from "@/i18n"
import { api, usd, type JsonSchema, type ToolDetail, type TrialResult } from "@/lib/api"
import { BILLING_INFO, PRICE_SOURCE_LABEL } from "@/lib/labels"

type Props = {
  /** "<provider>/<tool>"; null closes the sheet. */
  toolId: string | null
  onClose: () => void
  /** Switch the tool on or off (same as the switch in the list). */
  onToggle: (toolId: string, enabled: boolean) => Promise<void>
}

/** Tool details drawer: description, billing, price source, parameters, and a trial run for free tools only. */
export function ToolDetailsSheet({ toolId, onClose, onToggle }: Props) {
  const q = useCli(["describe", toolId], () => api.describe(toolId!), { enabled: toolId != null })
  const tool = q.data && q.data.id === toolId ? q.data : null
  return (
    <Sheet open={toolId != null} onOpenChange={(o) => (o ? null : onClose())}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b">
          <SheetTitle className="pr-8">{tool?.title ?? tool?.name ?? toolId}</SheetTitle>
          <SheetDescription className="font-mono text-xs">{toolId}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="space-y-5 p-4">
            <QueryState loading={q.loading} error={q.error} hasData={tool != null}>
              {tool ? (
                <Details
                  key={tool.id}
                  tool={tool}
                  onToggle={async (on) => {
                    await onToggle(tool.id, on)
                    await q.reload()
                  }}
                />
              ) : null}
            </QueryState>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}

type Param = { name: string; type: string; required: boolean; description: string; schema: JsonSchema }

export function schemaParams(schema: JsonSchema | undefined): Param[] {
  const req = new Set(schema?.required ?? [])
  return Object.entries(schema?.properties ?? {}).map(([name, s]) => ({
    name,
    type: Array.isArray(s.type) ? s.type.join(" | ") : s.type ?? (s.enum ? "enum" : "any"),
    required: req.has(name),
    description: [s.description, s.enum ? i18n.t("toolSheet.enum", { values: s.enum.map(String).join(i18n.t("common.listSep")) }) : ""].filter(Boolean).join(" "),
    schema: s,
  }))
}

const SIMPLE = new Set(["string", "number", "integer", "boolean"])

/** Why a trial run is not offered, or null if it is. Only tools whose effective billing is "free" may run. */
export function trialBlockedReason(t: Pick<ToolDetail, "billing" | "enabled" | "unavailable">): string | null {
  if (!t.enabled) return i18n.t("toolSheet.blocked.disabled")
  if (t.unavailable) return i18n.t("toolSheet.blocked.unavailable")
  if (t.billing === "paid") return i18n.t("toolSheet.blocked.paid")
  if (t.billing !== "free") return i18n.t("toolSheet.blocked.unknown")
  return null
}

function Details({ tool, onToggle }: { tool: ToolDetail; onToggle: (on: boolean) => Promise<void> }) {
  const { t } = useTranslation()
  const params = schemaParams(tool.inputSchema)
  const [rawOpen, setRawOpen] = useState(false)
  const [toggling, setToggling] = useState(false)
  const billing = BILLING_INFO[tool.billing] ?? { label: tool.billing, variant: "outline" as const }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={billing.variant}>{billing.label}</Badge>
        <Badge variant="outline">
          {t("toolSheet.price", { price: usd(tool.priceUsd), source: PRICE_SOURCE_LABEL[tool.priceSource] ?? tool.priceSource })}
        </Badge>
        <Badge variant="outline">{t("toolSheet.provider", { name: tool.provider })}</Badge>
      </div>
      {tool.description ? <p className="text-sm whitespace-pre-wrap text-muted-foreground">{tool.description}</p> : null}
      <Field orientation="horizontal" className="rounded-lg border p-3">
        <FieldLabel htmlFor="tool-detail-switch" className="flex-1">
          {tool.enabled ? t("toolSheet.on") : t("toolSheet.off")}
        </FieldLabel>
        <Switch
          id="tool-detail-switch"
          checked={tool.enabled}
          disabled={toggling}
          onCheckedChange={async (on) => {
            setToggling(true)
            try {
              await onToggle(on)
            } finally {
              setToggling(false)
            }
          }}
        />
      </Field>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">{t("toolSheet.params")}</h3>
        {params.length ? (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("toolSheet.col.name")}</TableHead>
                  <TableHead>{t("toolSheet.col.type")}</TableHead>
                  <TableHead>{t("toolSheet.col.required")}</TableHead>
                  <TableHead>{t("toolSheet.col.description")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {params.map((p) => (
                  <TableRow key={p.name}>
                    <TableCell className="font-mono text-xs">{p.name}</TableCell>
                    <TableCell className="font-mono text-xs">{p.type}</TableCell>
                    <TableCell>{p.required ? t("common.yes") : t("common.no")}</TableCell>
                    <TableCell className="max-w-56 text-xs whitespace-normal text-muted-foreground">{p.description || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("toolSheet.noParams")}</p>
        )}
        <Collapsible open={rawOpen} onOpenChange={setRawOpen}>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="-ml-2">
              <ChevronDownIcon className={rawOpen ? "rotate-180 transition-transform" : "transition-transform"} />
              {t("toolSheet.rawSchema")}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">{JSON.stringify(tool.inputSchema ?? {}, null, 2)}</pre>
          </CollapsibleContent>
        </Collapsible>
      </section>

      <Separator />
      <TrialRun tool={tool} params={params} />
    </>
  )
}

function TrialRun({ tool, params }: { tool: ToolDetail; params: Param[] }) {
  const { t } = useTranslation()
  const blocked = trialBlockedReason(tool)
  const simple = params.every((p) => SIMPLE.has(String(p.schema.type)))
  const [values, setValues] = useState<Record<string, string>>({})
  const [json, setJson] = useState(() => JSON.stringify(Object.fromEntries(params.filter((p) => p.required).map((p) => [p.name, ""])), null, 2))
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<TrialResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  function collect(): Record<string, unknown> | string {
    if (!simple) {
      try {
        const v = JSON.parse(json || "{}")
        return v && typeof v === "object" && !Array.isArray(v) ? v : t("toolSheet.trial.notObject")
      } catch {
        return t("toolSheet.trial.badJson")
      }
    }
    const out: Record<string, unknown> = {}
    for (const p of params) {
      const raw = (values[p.name] ?? "").trim()
      if (!raw) {
        if (p.required) return t("toolSheet.trial.required", { name: p.name })
        continue
      }
      const type = String(p.schema.type)
      if (type === "number" || type === "integer") {
        const n = Number(raw)
        if (!Number.isFinite(n) || (type === "integer" && !Number.isInteger(n))) return t(type === "integer" ? "toolSheet.trial.integer" : "toolSheet.trial.number", { name: p.name })
        out[p.name] = n
      } else if (type === "boolean") out[p.name] = raw === "true" || raw === t("common.yes")
      else out[p.name] = raw
    }
    return out
  }

  async function run(e: FormEvent) {
    e.preventDefault()
    const args = collect()
    setResult(null)
    if (typeof args === "string") return setError(args)
    setError(null)
    setRunning(true)
    try {
      setResult(await api.tryTool(tool.id, args))
    } catch (err) {
      setError(t("toolSheet.trial.failed", { error: errorText(err) }))
    } finally {
      setRunning(false)
    }
  }

  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <FlaskConicalIcon className="size-4" />
        {t("toolSheet.trial.title")}
      </h3>
      {blocked ? (
        <>
          <Button disabled>
            <FlaskConicalIcon />
            {t("toolSheet.trial.run")}
          </Button>
          <p className="text-xs text-muted-foreground" data-testid="trial-blocked">
            {blocked}
          </p>
        </>
      ) : (
        <form onSubmit={run}>
          <FieldGroup className="gap-3">
            {simple ? (
              params.map((p) => (
                <Field key={p.name}>
                  <FieldLabel htmlFor={`trial-${p.name}`}>
                    {p.name}
                    {p.required ? <span className="text-destructive">*</span> : null}
                  </FieldLabel>
                  <Input
                    id={`trial-${p.name}`}
                    value={values[p.name] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
                    placeholder={p.schema.type === "boolean" ? t("toolSheet.trial.boolean") : p.description || p.type}
                    autoComplete="off"
                  />
                </Field>
              ))
            ) : (
              <Field>
                <FieldLabel htmlFor="trial-json">{t("toolSheet.trial.json")}</FieldLabel>
                <Textarea id="trial-json" className="font-mono text-xs" rows={6} value={json} onChange={(e) => setJson(e.target.value)} />
              </Field>
            )}
            <FieldDescription>{t("toolSheet.trial.hint")}</FieldDescription>
            <div>
              <Button type="submit" disabled={running}>
                {running ? <Spinner /> : <FlaskConicalIcon />}
                {t("toolSheet.trial.run")}
              </Button>
            </div>
          </FieldGroup>
        </form>
      )}
      {error ? (
        <Alert variant="destructive">
          <InfoIcon />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {result ? <TrialOutcome result={result} /> : null}
    </section>
  )
}

const BLOCK_CODES = ["not_free", "disabled_by_user", "billing_unknown"]

function TrialOutcome({ result }: { result: TrialResult }) {
  const { t } = useTranslation()
  const text = result.content
    .map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type}]`))
    .join("\n")
    .slice(0, 4000)
  if (result.blocked)
    return (
      <Alert>
        <InfoIcon />
        <AlertTitle>{t("toolSheet.outcome.blocked")}</AlertTitle>
        <AlertDescription>{t(`toolSheet.outcome.${BLOCK_CODES.includes(result.code ?? "") ? result.code : "default"}`)}</AlertDescription>
      </Alert>
    )
  return (
    <div className="space-y-2" data-testid="trial-result">
      <div className="text-sm font-medium">{result.ok ? t("toolSheet.outcome.ok") : t("toolSheet.outcome.error")}</div>
      <pre className="max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap">{text || t("toolSheet.outcome.empty")}</pre>
    </div>
  )
}
