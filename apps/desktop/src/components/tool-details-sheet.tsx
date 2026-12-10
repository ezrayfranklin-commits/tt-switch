import { useState, type FormEvent } from "react"
import { ChevronDownIcon, FlaskConicalIcon, InfoIcon } from "lucide-react"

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
  const t = q.data && q.data.id === toolId ? q.data : null
  return (
    <Sheet open={toolId != null} onOpenChange={(o) => (o ? null : onClose())}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b">
          <SheetTitle className="pr-8">{t?.title ?? t?.name ?? toolId}</SheetTitle>
          <SheetDescription className="font-mono text-xs">{toolId}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="space-y-5 p-4">
            <QueryState loading={q.loading} error={q.error} hasData={t != null}>
              {t ? (
                <Details
                  key={t.id}
                  tool={t}
                  onToggle={async (on) => {
                    await onToggle(t.id, on)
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
    description: [s.description, s.enum ? `可选值：${s.enum.map(String).join("、")}` : ""].filter(Boolean).join(" "),
    schema: s,
  }))
}

const SIMPLE = new Set(["string", "number", "integer", "boolean"])

/** Why a trial run is not offered, or null if it is. Only tools whose effective billing is "free" may run. */
export function trialBlockedReason(t: Pick<ToolDetail, "billing" | "enabled" | "unavailable">): string | null {
  if (!t.enabled) return "这个工具已关闭，先打开上方的开关。"
  if (t.unavailable) return "这个工具暂时不可用。"
  if (t.billing === "paid") return "付费工具不能试运行，避免产生费用。Agent 调用时仍按你的付费授权和上限执行。"
  if (t.billing !== "free") return "计费未知，可能收费，所以不能试运行。"
  return null
}

function Details({ tool: t, onToggle }: { tool: ToolDetail; onToggle: (on: boolean) => Promise<void> }) {
  const params = schemaParams(t.inputSchema)
  const [rawOpen, setRawOpen] = useState(false)
  const [toggling, setToggling] = useState(false)
  const billing = BILLING_INFO[t.billing] ?? { label: t.billing, variant: "outline" as const }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={billing.variant}>{billing.label}</Badge>
        <Badge variant="outline">
          单次 {usd(t.priceUsd)} · 价格来源：{PRICE_SOURCE_LABEL[t.priceSource] ?? t.priceSource}
        </Badge>
        <Badge variant="outline">供应商 {t.provider}</Badge>
      </div>
      {t.description ? <p className="text-sm whitespace-pre-wrap text-muted-foreground">{t.description}</p> : null}
      <Field orientation="horizontal" className="rounded-lg border p-3">
        <FieldLabel htmlFor="tool-detail-switch" className="flex-1">
          {t.enabled ? "已启用：Agent 可以搜到并调用" : "已关闭：Agent 搜不到，也调不了"}
        </FieldLabel>
        <Switch
          id="tool-detail-switch"
          checked={t.enabled}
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
        <h3 className="text-sm font-medium">参数</h3>
        {params.length ? (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>字段名</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>必填</TableHead>
                  <TableHead>说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {params.map((p) => (
                  <TableRow key={p.name}>
                    <TableCell className="font-mono text-xs">{p.name}</TableCell>
                    <TableCell className="font-mono text-xs">{p.type}</TableCell>
                    <TableCell>{p.required ? "是" : "否"}</TableCell>
                    <TableCell className="max-w-56 text-xs whitespace-normal text-muted-foreground">{p.description || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">这个工具不需要参数。</p>
        )}
        <Collapsible open={rawOpen} onOpenChange={setRawOpen}>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="-ml-2">
              <ChevronDownIcon className={rawOpen ? "rotate-180 transition-transform" : "transition-transform"} />
              原始参数定义
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">{JSON.stringify(t.inputSchema ?? {}, null, 2)}</pre>
          </CollapsibleContent>
        </Collapsible>
      </section>

      <Separator />
      <TrialRun tool={t} params={params} />
    </>
  )
}

function TrialRun({ tool, params }: { tool: ToolDetail; params: Param[] }) {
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
        return v && typeof v === "object" && !Array.isArray(v) ? v : "参数需要是一个 JSON 对象，例如 {\"query\": \"weather\"}。"
      } catch {
        return "参数不是有效的 JSON。"
      }
    }
    const out: Record<string, unknown> = {}
    for (const p of params) {
      const raw = (values[p.name] ?? "").trim()
      if (!raw) {
        if (p.required) return `请填写必填参数 ${p.name}。`
        continue
      }
      const type = String(p.schema.type)
      if (type === "number" || type === "integer") {
        const n = Number(raw)
        if (!Number.isFinite(n) || (type === "integer" && !Number.isInteger(n))) return `${p.name} 需要是${type === "integer" ? "整数" : "数字"}。`
        out[p.name] = n
      } else if (type === "boolean") out[p.name] = raw === "true" || raw === "是"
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
      setError(`试运行没有完成：${errorText(err)}`)
    } finally {
      setRunning(false)
    }
  }

  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <FlaskConicalIcon className="size-4" />
        免费试运行
      </h3>
      {blocked ? (
        <>
          <Button disabled>
            <FlaskConicalIcon />
            试运行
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
                    placeholder={p.schema.type === "boolean" ? "true 或 false" : p.description || p.type}
                    autoComplete="off"
                  />
                </Field>
              ))
            ) : (
              <Field>
                <FieldLabel htmlFor="trial-json">参数（JSON）</FieldLabel>
                <Textarea id="trial-json" className="font-mono text-xs" rows={6} value={json} onChange={(e) => setJson(e.target.value)} />
              </Field>
            )}
            <FieldDescription>只有免费工具可以试运行，后台也会再检查一次，付费或计费未知的工具会被拦下，不会扣费。</FieldDescription>
            <div>
              <Button type="submit" disabled={running}>
                {running ? <Spinner /> : <FlaskConicalIcon />}
                试运行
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

const BLOCK_TEXT: Record<string, string> = {
  not_free: "这个工具不是免费工具，试运行已拦下，没有发出请求。",
  disabled_by_user: "这个工具已关闭，试运行已拦下。",
  billing_unknown: "计费未知，试运行已拦下，没有发出请求。",
}

function TrialOutcome({ result }: { result: TrialResult }) {
  const text = result.content
    .map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type}]`))
    .join("\n")
    .slice(0, 4000)
  if (result.blocked)
    return (
      <Alert>
        <InfoIcon />
        <AlertTitle>已拦下</AlertTitle>
        <AlertDescription>{BLOCK_TEXT[result.code ?? ""] ?? "试运行已拦下，没有发出请求。"}</AlertDescription>
      </Alert>
    )
  return (
    <div className="space-y-2" data-testid="trial-result">
      <div className="text-sm font-medium">{result.ok ? "返回结果" : "供应商返回了错误"}</div>
      <pre className="max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap">{text || "（空）"}</pre>
    </div>
  )
}
