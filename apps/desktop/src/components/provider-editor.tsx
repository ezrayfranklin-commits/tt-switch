// Full-page add / edit form. Layout (preset pills, "只需填写 API Key" hint, big icon, name + note row, website,
// API Key with eye toggle and a 「获取 API Key」 link, bottom-right 取消 / + 添加) ported from CC Switch
// src/components/providers/{AddProviderDialog,forms/BasicFormFields,forms/ApiKeyInput}.tsx
// (https://github.com/farion1231/cc-switch, MIT, Copyright (c) 2025 Jason Young).
import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { ChevronDownIcon, DownloadIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon, LightbulbIcon, PlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { ImportMcpDialog } from "@/components/import-mcp-dialog"
import { QueryState } from "@/components/page"
import { ProviderIcon } from "@/components/provider-icon"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, type Billing, type ProviderInput, type ProviderPreset, type ProviderStatus } from "@/lib/api"
import { PRESET_INFO, PRESET_PILLS, QUICK_CAPS_USD } from "@/lib/labels"
import { testProvider } from "@/lib/provider-checks"
import { KEY_PAGE, PROVIDER_HOME } from "@/lib/provider-meta"
import { cn } from "@/lib/utils"

export type ProviderEditorTarget =
  | { mode: "add"; preset?: string; copyOf?: ProviderStatus }
  | { mode: "edit"; provider: ProviderStatus; focus?: "key" | "paid" }

export const editorTitle = (t: ProviderEditorTarget) => (t.mode === "edit" ? `编辑 ${t.provider.name}` : "添加供应商")

/** Add or edit a provider on its own page. The key only ever leaves through api.addProvider / updateProvider (stdin). */
export function ProviderEditorPage({ target, onClose }: { target: ProviderEditorTarget; onClose: () => void }) {
  const presets = useCli(["presets"], api.presets)
  const providers = useCli(["providers"], api.providers)
  const key = target.mode === "add" ? `add:${target.preset ?? ""}:${target.copyOf?.id ?? ""}` : `edit:${target.provider.id}:${target.focus ?? ""}`
  return (
    <div className="px-6 pb-6">
      <QueryState loading={presets.loading} error={presets.error} hasData={presets.data != null}>
        {presets.data ? (
          <ProviderForm key={key} target={target} presets={presets.data} existingIds={(providers.data ?? []).map((p) => p.id)} onClose={onClose} />
        ) : null}
      </QueryState>
    </div>
  )
}

type Pair = { k: string; v: string }

function freeId(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base}-${n}`)) n++
  return `${base}-${n}`
}

const isHttpUrl = (s: string) => {
  try {
    const u = new URL(s)
    return u.protocol === "http:" || u.protocol === "https:"
  } catch {
    return false
  }
}

/** Where to get a key for this preset: the platform's key page, else its signup page. */
function keyLink(kind: string, preset?: ProviderPreset) {
  return KEY_PAGE[kind]?.url ?? KEY_PAGE[kind.replace(/-mcp$/, "")]?.url ?? preset?.signupUrl ?? null
}

/** The `stdio <command>` / URL the CLI reports, split back into form fields (copying an MCP provider). */
function transportOf(endpoint: string | null | undefined): { transport: "stdio" | "http"; command: string; url: string } {
  if (endpoint && /^https?:\/\//.test(endpoint)) return { transport: "http", command: "", url: endpoint }
  return { transport: "stdio", command: endpoint?.replace(/^stdio:?\s*/, "") ?? "", url: "" }
}

function ProviderForm({
  target,
  presets,
  existingIds,
  onClose,
}: {
  target: ProviderEditorTarget
  presets: ProviderPreset[]
  existingIds: string[]
  onClose: () => void
}) {
  const qc = useQueryClient()
  const editing = target.mode === "edit" ? target.provider : null
  const copy = target.mode === "add" ? target.copyOf : undefined
  const from = editing ?? copy
  const initialKind = from?.kind ?? (target.mode === "add" ? (target.preset ?? "") : "")
  const [kind, setKind] = useState<string>(initialKind)
  const preset = presets.find((p) => p.kind === kind)
  const info = PRESET_INFO[kind]
  const takesKey = Boolean(preset?.keyEnv)
  const isMcp = kind === "mcp"

  const [name, setName] = useState(editing ? editing.name : copy ? `${copy.name} 副本` : (preset?.name ?? ""))
  const [notes, setNotes] = useState(from?.notes ?? "")
  const [website, setWebsite] = useState(from?.website ?? "")

  const [key, setKey] = useState("")
  const [showKey, setShowKey] = useState(false)
  const [clearKey, setClearKey] = useState(false)
  const [keySource, setKeySource] = useState<"store" | "env">(from?.keySource === "env" && from.hasKey ? "env" : "store")
  const [keyEnv, setKeyEnv] = useState(from?.keyEnvName ?? "")

  const [allowPaid, setAllowPaid] = useState(from?.paidAllowed ?? false)
  const [maxCost, setMaxCost] = useState(from?.maxCostPerCallUsd == null ? "" : String(from.maxCostPerCallUsd))
  const [billing, setBilling] = useState<Billing | "default">((from?.billing as Billing | "default" | undefined) ?? (initialKind === "mcp" ? "unknown" : "default"))

  const [id, setId] = useState("")
  const [endpoint, setEndpoint] = useState(copy && copy.kind !== "mcp" ? (copy.endpoint ?? "") : "")
  const [advancedOpen, setAdvancedOpen] = useState(keySource === "env")

  const copied = copy?.kind === "mcp" ? transportOf(copy.endpoint) : null
  const [transport, setTransport] = useState<"stdio" | "http" | "sse">(copied?.transport ?? "stdio")
  const [command, setCommand] = useState(copied?.command ?? "")
  const [args, setArgs] = useState("")
  const [url, setUrl] = useState(copied?.url ?? "")
  const [pairs, setPairs] = useState<Pair[]>([])
  const [showValues, setShowValues] = useState(false)

  const [saving, setSaving] = useState(false)

  const label = info?.label ?? preset?.name ?? kind
  const cost = maxCost.trim() === "" ? NaN : Number(maxCost)
  const costInvalid = allowPaid && !(Number.isFinite(cost) && cost >= 0)
  const mcpInvalid = isMcp && !editing && (transport === "stdio" ? !command.trim() : !url.trim())
  const websiteInvalid = website.trim() !== "" && !isHttpUrl(website.trim())
  const notesInvalid = notes.trim().length > 200
  const invalid = costInvalid || mcpInvalid || websiteInvalid || notesInvalid
  const suggestedId = preset ? freeId(preset.defaultId, existingIds) : ""
  const getKey = keyLink(kind, preset)

  function pickPreset(k: string) {
    if (!k || k === kind) return
    const next = presets.find((p) => p.kind === k)
    // Keep a name the user typed; replace the previous preset's default name.
    if (!name.trim() || name === preset?.name) setName(next?.name ?? "")
    setKind(k)
    setKey("")
    setKeyEnv("")
    setBilling(k === "mcp" ? "unknown" : "default")
  }

  function secrets(): ProviderInput["secrets"] {
    const filled = pairs.filter((p) => p.k.trim())
    if (!filled.length) return undefined
    const map = Object.fromEntries(filled.map((p) => [p.k.trim(), p.v]))
    const stdio = editing ? Boolean(editing.endpoint?.startsWith("stdio")) : transport === "stdio"
    return stdio ? { env: map, headers: {} } : { env: {}, headers: map }
  }

  /** Text fields: add sends what is filled; edit sends only what changed ("" clears). */
  function changed(value: string, before: string | null | undefined): string | undefined {
    const v = value.trim()
    if (editing) return v === (before ?? "") ? undefined : v
    return v || undefined
  }

  function input(): ProviderInput {
    const envName = keyEnv.trim() || preset?.keyEnv || ""
    let keyMode: ProviderInput["keyMode"] = editing ? "keep" : "none"
    if (takesKey) {
      if (clearKey) keyMode = "clear"
      else if (keySource === "env" && (!editing || editing.keySource !== "env" || envName !== editing.keyEnvName)) keyMode = "env"
      else if (keySource === "store" && key.trim()) keyMode = "store"
    }
    const n = name.trim()
    return {
      preset: kind,
      id: editing ? undefined : id.trim() || (suggestedId !== preset?.defaultId ? suggestedId : undefined),
      name: n && n !== (editing?.name ?? preset?.name) ? n : undefined,
      notes: changed(notes, editing?.notes),
      website: changed(website, editing?.website),
      endpoint: !isMcp && endpoint.trim() ? endpoint.trim() : undefined,
      keyMode,
      key: keyMode === "store" ? key.trim() : undefined,
      keyEnv: keyMode === "env" ? envName : undefined,
      allowPaid,
      maxCostUsd: allowPaid ? cost : undefined,
      billing: isMcp ? billing : undefined,
      transport:
        isMcp && !editing
          ? transport === "stdio"
            ? { type: "stdio", command: command.trim(), args: args.split(/\s+/).filter(Boolean) }
            : { type: transport, url: url.trim() }
          : undefined,
      secrets: isMcp ? secrets() : undefined,
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!preset || invalid) return
    setSaving(true)
    try {
      const p = editing ? await api.updateProvider(editing.id, input()) : await api.addProvider(input())
      setKey("")
      toast.success(editing ? `已保存 ${p.name}` : `已添加 ${p.name}`)
      await qc.invalidateQueries({ queryKey: ["providers"] })
      onClose()
      // A new provider gets the free connection test right away; the result shows on its card.
      if (!editing && p.canTest) void testProvider(p)
    } catch (err) {
      toast.error("保存失败", { description: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  const savedHint = editing?.keySource === "store" && editing.keyHint ? editing.keyHint : null

  return (
    <form onSubmit={submit} className="mx-auto flex max-w-4xl flex-col gap-0">
      <div className="space-y-6 rounded-2xl border bg-card p-6 shadow-xs">
        {!editing ? (
          <section className="space-y-3">
            <div className="text-sm font-medium" id="preset-pills-label">
              预设供应商
            </div>
            <div role="radiogroup" aria-labelledby="preset-pills-label" className="flex flex-wrap gap-2">
              {PRESET_PILLS.map((k) =>
                k === "import" ? (
                  <ImportMcpDialog key={k} onImported={onClose}>
                    <button type="button" className={pill(false)}>
                      <DownloadIcon className="size-4" />
                      导入已有 MCP
                    </button>
                  </ImportMcpDialog>
                ) : presets.some((p) => p.kind === k) ? (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={kind === k}
                    aria-label={PRESET_INFO[k]?.label ?? k}
                    className={pill(kind === k)}
                    onClick={() => pickPreset(k)}
                  >
                    {PRESET_INFO[k]?.label ?? k}
                  </button>
                ) : null,
              )}
            </div>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <LightbulbIcon className="size-4 text-amber-500" />
              {isMcp
                ? "填写启动命令或地址；计费方式选「免费」后才会被调用"
                : preset && !takesKey
                  ? "无需 API Key，直接添加即可"
                  : "只需填写 API Key，请求地址已预设"}
            </p>
            {copy ? <p className="text-sm text-muted-foreground">正在复制「{copy.name}」的设置。Key 不会被复制，请重新填写。</p> : null}
          </section>
        ) : null}

        {preset ? (
          <FieldGroup className="gap-5">
            <div className="flex flex-col items-center gap-2 py-2">
              <ProviderIcon kind={kind} name={name || label} size="lg" />
              <p className="max-w-xl text-center text-xs text-muted-foreground">{info?.description ?? preset.description}</p>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="provider-name">供应商名称</FieldLabel>
                <Input id="provider-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={preset.name} />
              </Field>
              <Field data-invalid={notesInvalid || undefined}>
                <FieldLabel htmlFor="provider-notes">备注</FieldLabel>
                <Input
                  id="provider-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="例如：公司专用账号"
                  aria-invalid={notesInvalid || undefined}
                />
                {notesInvalid ? <FieldDescription>备注最多 200 个字。</FieldDescription> : null}
              </Field>
            </div>

            <Field data-invalid={websiteInvalid || undefined}>
              <FieldLabel htmlFor="provider-website">官网链接</FieldLabel>
              <Input
                id="provider-website"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder={PROVIDER_HOME[kind] ?? "https://"}
                spellCheck={false}
                aria-invalid={websiteInvalid || undefined}
              />
              {websiteInvalid ? <FieldDescription>请填写以 http:// 或 https:// 开头的网址。</FieldDescription> : null}
            </Field>

            {takesKey ? (
              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor="provider-key">API Key</FieldLabel>
                  {getKey ? (
                    <a
                      href={getKey}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-blue-500 hover:underline"
                      aria-label={`去 ${label} 获取 API Key`}
                    >
                      获取 API Key
                      <ExternalLinkIcon className="size-3" />
                    </a>
                  ) : null}
                </div>
                <InputGroup className="h-10">
                  <InputGroupInput
                    id="provider-key"
                    type={showKey ? "text" : "password"}
                    value={key}
                    onChange={(e) => {
                      setKey(e.target.value)
                      if (e.target.value) setClearKey(false)
                    }}
                    placeholder={
                      clearKey ? "保存后清除已保存的 Key" : savedHint ? `已保存（${savedHint}），留空保持不变` : "粘贴 API Key"
                    }
                    disabled={keySource === "env"}
                    autoFocus={target.mode === "edit" ? target.focus === "key" : Boolean(target.preset)}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-1p-ignore
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      onClick={() => setShowKey((s) => !s)}
                      aria-label={showKey ? "隐藏 Key" : "显示 Key"}
                      disabled={!key}
                    >
                      {showKey ? <EyeOffIcon /> : <EyeIcon />}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>
                  {savedHint && !clearKey ? (
                    <>
                      当前 Key <span className="font-mono">{savedHint}</span>。填写新 Key 会替换它。
                      <Button type="button" variant="link" size="xs" className="h-auto px-1" onClick={() => setClearKey(true)}>
                        清除已保存 Key
                      </Button>
                    </>
                  ) : keySource === "env" ? (
                    `从环境变量 ${keyEnv.trim() || preset.keyEnv} 读取，不保存到本机文件。`
                  ) : (
                    "只保存在本机（仅你的账户可读），界面只显示末 4 位。"
                  )}
                </FieldDescription>
              </Field>
            ) : null}

            {isMcp ? (
              <McpFields
                editing={editing}
                billing={billing}
                setBilling={setBilling}
                transport={transport}
                setTransport={setTransport}
                command={command}
                setCommand={setCommand}
                args={args}
                setArgs={setArgs}
                url={url}
                setUrl={setUrl}
                pairs={pairs}
                setPairs={setPairs}
                showValues={showValues}
                setShowValues={setShowValues}
              />
            ) : null}

            <FieldSet className="rounded-xl border bg-muted/30 p-4">
              <FieldLegend variant="label">付费上限</FieldLegend>
              <FieldLabel htmlFor="provider-allow-paid">
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldTitle>允许付费调用</FieldTitle>
                    <FieldDescription>默认关闭：只调用免费工具，不会扣费。</FieldDescription>
                  </FieldContent>
                  <Switch
                    id="provider-allow-paid"
                    checked={allowPaid}
                    onCheckedChange={setAllowPaid}
                    autoFocus={target.mode === "edit" && target.focus === "paid"}
                  />
                </Field>
              </FieldLabel>
              {allowPaid ? (
                <Field data-invalid={costInvalid || undefined}>
                  <FieldLabel htmlFor="provider-max-cost">单次调用上限（美元）</FieldLabel>
                  <div className="flex flex-wrap items-center gap-2">
                    <InputGroup className="w-32">
                      <InputGroupAddon>$</InputGroupAddon>
                      <InputGroupInput
                        id="provider-max-cost"
                        inputMode="decimal"
                        value={maxCost}
                        onChange={(e) => setMaxCost(e.target.value)}
                        placeholder="0.05"
                        aria-invalid={costInvalid || undefined}
                      />
                    </InputGroup>
                    {QUICK_CAPS_USD.map((v) => (
                      <Button key={v} type="button" size="xs" variant="outline" onClick={() => setMaxCost(String(v))}>
                        ${v}
                      </Button>
                    ))}
                  </div>
                  <FieldDescription>
                    {costInvalid ? "请填写不小于 0 的金额。" : "单次调用价格超过这个数就会被拦截；价格未知的工具一律拦截。"}
                  </FieldDescription>
                </Field>
              ) : null}
            </FieldSet>

            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="-ml-2">
                  <ChevronDownIcon className={advancedOpen ? "rotate-180 transition-transform" : "transition-transform"} />
                  高级设置
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <FieldGroup className="gap-4 pt-3">
                  {!editing ? (
                    <Field>
                      <FieldLabel htmlFor="provider-id">ID</FieldLabel>
                      <Input id="provider-id" value={id} onChange={(e) => setId(e.target.value)} placeholder={suggestedId} spellCheck={false} />
                      <FieldDescription>Agent 看到的工具名前缀，只能用小写字母、数字和连字符。</FieldDescription>
                    </Field>
                  ) : null}
                  {!isMcp ? (
                    <Field>
                      <FieldLabel htmlFor="provider-endpoint">请求地址</FieldLabel>
                      <Input
                        id="provider-endpoint"
                        value={endpoint}
                        onChange={(e) => setEndpoint(e.target.value)}
                        placeholder={editing?.endpoint ?? preset.endpoint ?? ""}
                        spellCheck={false}
                      />
                      <FieldDescription>已按平台预设，一般不用改。</FieldDescription>
                    </Field>
                  ) : null}
                  {takesKey ? (
                    <FieldSet>
                      <FieldLegend variant="label">Key 的保存方式</FieldLegend>
                      <RadioGroup value={keySource} onValueChange={(v) => setKeySource(v as "store" | "env")}>
                        <Field orientation="horizontal">
                          <RadioGroupItem value="store" id="key-source-store" />
                          <FieldLabel htmlFor="key-source-store" className="font-normal">
                            保存在本机（推荐）
                          </FieldLabel>
                        </Field>
                        <Field orientation="horizontal">
                          <RadioGroupItem value="env" id="key-source-env" />
                          <FieldLabel htmlFor="key-source-env" className="font-normal">
                            从环境变量读取
                          </FieldLabel>
                        </Field>
                      </RadioGroup>
                      {keySource === "env" ? (
                        <Field>
                          <FieldLabel htmlFor="provider-key-env">环境变量名</FieldLabel>
                          <Input id="provider-key-env" value={keyEnv} onChange={(e) => setKeyEnv(e.target.value)} placeholder={preset.keyEnv} spellCheck={false} />
                          <FieldDescription>从「访达」或程序坞打开桌面应用时，读不到在终端里设置的环境变量。</FieldDescription>
                        </Field>
                      ) : null}
                    </FieldSet>
                  ) : null}
                </FieldGroup>
              </CollapsibleContent>
            </Collapsible>
          </FieldGroup>
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">先在上面选一个预设供应商。</p>
        )}
      </div>

      <div className="sticky bottom-0 -mx-6 mt-6 flex justify-end gap-3 border-t bg-background/95 px-6 py-4 backdrop-blur">
        <Button type="button" variant="outline" size="lg" onClick={onClose}>
          取消
        </Button>
        <Button type="submit" size="lg" className="bg-blue-500 text-white hover:bg-blue-600" disabled={!preset || saving || invalid}>
          {saving ? <Spinner /> : editing ? null : <PlusIcon />}
          {editing ? "保存" : "添加"}
        </Button>
      </div>
    </form>
  )
}

const pill = (on: boolean) =>
  cn(
    "inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
    on ? "bg-blue-500 text-white shadow-sm" : "bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground",
  )

function McpFields(p: {
  editing: ProviderStatus | null
  billing: Billing | "default"
  setBilling: (b: Billing | "default") => void
  transport: "stdio" | "http" | "sse"
  setTransport: (t: "stdio" | "http" | "sse") => void
  command: string
  setCommand: (s: string) => void
  args: string
  setArgs: (s: string) => void
  url: string
  setUrl: (s: string) => void
  pairs: Pair[]
  setPairs: (p: Pair[]) => void
  showValues: boolean
  setShowValues: (b: boolean) => void
}) {
  const stdio = p.editing ? Boolean(p.editing.endpoint?.startsWith("stdio")) : p.transport === "stdio"
  const what = stdio ? "环境变量" : "请求头"
  return (
    <>
      <FieldSet>
        <FieldLegend variant="label">计费方式</FieldLegend>
        <RadioGroup value={p.billing === "default" ? "unknown" : p.billing} onValueChange={(v) => p.setBilling(v as Billing)} className="flex gap-4">
          {(
            [
              ["free", "免费"],
              ["paid", "付费"],
              ["unknown", "未知"],
            ] as const
          ).map(([v, l]) => (
            <Field key={v} orientation="horizontal" className="w-auto">
              <RadioGroupItem value={v} id={`mcp-billing-${v}`} />
              <FieldLabel htmlFor={`mcp-billing-${v}`} className="font-normal">
                {l}
              </FieldLabel>
            </Field>
          ))}
        </RadioGroup>
        <FieldDescription>计费未知的服务器，所有调用都会被拦截。确认它不花钱时选「免费」。</FieldDescription>
      </FieldSet>

      {p.editing ? (
        <Field>
          <FieldLabel>连接方式</FieldLabel>
          <div className="font-mono text-xs break-all text-muted-foreground">{p.editing.endpoint}</div>
          <FieldDescription>连接方式不能直接改，需要删除后重新添加。</FieldDescription>
        </Field>
      ) : (
        <FieldSet>
          <FieldLegend variant="label">连接方式</FieldLegend>
          <ToggleGroup type="single" variant="outline" size="sm" value={p.transport} onValueChange={(v) => v && p.setTransport(v as "stdio")}>
            <ToggleGroupItem value="stdio">本地命令</ToggleGroupItem>
            <ToggleGroupItem value="http">HTTP 地址</ToggleGroupItem>
            <ToggleGroupItem value="sse">SSE 地址</ToggleGroupItem>
          </ToggleGroup>
          {p.transport === "stdio" ? (
            <>
              <Field>
                <FieldLabel htmlFor="mcp-command">命令</FieldLabel>
                <Input id="mcp-command" value={p.command} onChange={(e) => p.setCommand(e.target.value)} placeholder="npx" spellCheck={false} />
              </Field>
              <Field>
                <FieldLabel htmlFor="mcp-args">参数</FieldLabel>
                <Input
                  id="mcp-args"
                  value={p.args}
                  onChange={(e) => p.setArgs(e.target.value)}
                  placeholder="-y @modelcontextprotocol/server-filesystem /tmp"
                  spellCheck={false}
                />
                <FieldDescription>用空格分隔。</FieldDescription>
              </Field>
            </>
          ) : (
            <Field>
              <FieldLabel htmlFor="mcp-url">地址</FieldLabel>
              <Input id="mcp-url" value={p.url} onChange={(e) => p.setUrl(e.target.value)} placeholder="https://example.com/mcp" spellCheck={false} />
            </Field>
          )}
        </FieldSet>
      )}

      <FieldSet>
        <div className="flex items-center justify-between">
          <FieldLegend variant="label">{what}</FieldLegend>
          <Button type="button" variant="ghost" size="xs" onClick={() => p.setShowValues(!p.showValues)} disabled={!p.pairs.length}>
            {p.showValues ? <EyeOffIcon /> : <EyeIcon />}
            {p.showValues ? "隐藏值" : "显示值"}
          </Button>
        </div>
        {p.pairs.map((pair, i) => (
          <div key={i} className="flex gap-2">
            <Input
              aria-label={`${what}名`}
              value={pair.k}
              onChange={(e) => p.setPairs(p.pairs.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))}
              placeholder={stdio ? "API_KEY" : "Authorization"}
              className="w-2/5 font-mono"
              spellCheck={false}
            />
            <Input
              aria-label={`${what}值`}
              type={p.showValues ? "text" : "password"}
              value={pair.v}
              onChange={(e) => p.setPairs(p.pairs.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))}
              autoComplete="off"
              spellCheck={false}
            />
            <Button type="button" variant="ghost" size="icon" aria-label="删除这一项" onClick={() => p.setPairs(p.pairs.filter((_, j) => j !== i))}>
              <XIcon />
            </Button>
          </div>
        ))}
        <div>
          <Button type="button" variant="outline" size="xs" onClick={() => p.setPairs([...p.pairs, { k: "", v: "" }])}>
            <PlusIcon />
            添加{what}
          </Button>
        </div>
        <FieldDescription>
          {p.editing ? `已保存的${what}不会显示。在这里填写后，保存时会整体替换；不填则保持不变。` : `值只保存在本机，不写进配置文件。`}
        </FieldDescription>
      </FieldSet>
    </>
  )
}
