// Full-page add / edit form. Layout (preset pills, "只需填写 API Key" hint, icon, API Key with eye toggle and a
// 「获取 API Key」 link, name / note / website, bottom-right 取消 / + 添加) ported from CC Switch
// src/components/providers/{AddProviderDialog,forms/BasicFormFields,forms/ApiKeyInput}.tsx
// (https://github.com/farion1231/cc-switch, MIT, Copyright (c) 2025 Jason Young).
import { useState, type FormEvent, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { CheckIcon, ChevronDownIcon, DownloadIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon, LightbulbIcon, PlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { ImportMcpDialog } from "@/components/import-mcp-dialog"
import { QueryState } from "@/components/page"
import { ProviderIcon } from "@/components/provider-icon"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, type Billing, type ProviderInput, type ProviderPreset, type ProviderStatus, type SecretHint } from "@/lib/api"
import { MORE_PRESETS, PILL_LABEL, PRESET_INFO, PRESET_PILLS, QUICK_CAPS_USD } from "@/lib/labels"
import { testProvider } from "@/lib/provider-checks"
import { KEY_PAGE, PROVIDER_HOME } from "@/lib/provider-meta"
import { cn } from "@/lib/utils"

/** What a card badge opened the editor for: the key field, the paid-call section, or a custom provider's billing choice. */
export type EditorFocus = "key" | "paid" | "billing"

export type ProviderEditorTarget =
  | { mode: "add"; preset?: string; copyOf?: ProviderStatus }
  | { mode: "edit"; provider: ProviderStatus; focus?: EditorFocus }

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

/** Header the key goes in unless the user picks another name; its value is then "Bearer <key>". */
export const DEFAULT_KEY_HEADER = "Authorization"

/** The header value for a key: "Bearer <key>" under Authorization (unless pasted with Bearer already), else the key itself. */
export function keyHeaderValue(header: string, key: string): string {
  const k = key.trim()
  return header.trim().toLowerCase() === "authorization" && !/^bearer\s/i.test(k) ? `Bearer ${k}` : k
}

/** Which saved header of a custom provider holds its API key: Authorization, else one named like a key or token, else the only one. */
export function savedKeyHeader(p: ProviderStatus | null | undefined): SecretHint | null {
  const hs = p?.upstreamHints?.headers ?? []
  return (
    hs.find((h) => h.name.toLowerCase() === "authorization") ??
    hs.find((h) => /key|token/i.test(h.name)) ??
    (hs.length === 1 ? hs[0] : null)
  )
}

/** "已保存（••••7f2a）" when the backend reports a tail, plain "已保存" when it cannot. */
const savedText = (hint: string | null | undefined) => (hint && /[^•]/.test(hint) ? `已保存（${hint}）` : "已保存")

/** A default name and ID for a custom provider: the address's host name, or the command's file name. */
function mcpDefaultName(transport: "stdio" | "http" | "sse", url: string, command: string): string {
  if (transport === "stdio") return command.trim().split(/[\\/]/).pop() ?? ""
  try {
    return new URL(url.trim()).hostname
  } catch {
    return ""
  }
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)

const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/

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

  /** A preset's starting name. The custom provider starts empty and falls back to the address's host name. */
  const defaultName = (k: string) => (k === "mcp" ? "" : (presets.find((p) => p.kind === k)?.name ?? ""))
  const [name, setName] = useState(editing ? editing.name : copy ? `${copy.name} 副本` : defaultName(initialKind))
  const [notes, setNotes] = useState(from?.notes ?? "")
  const [website, setWebsite] = useState(from?.website ?? "")

  const [key, setKey] = useState("")
  const [showKey, setShowKey] = useState(false)
  const [clearKey, setClearKey] = useState(false)
  const [keySource, setKeySource] = useState<"store" | "env">(from?.keySource === "env" && from.hasKey ? "env" : "store")
  const [keyEnv, setKeyEnv] = useState(from?.keyEnvName ?? "")

  const [allowPaid, setAllowPaid] = useState(from?.paidAllowed ?? false)
  const [maxCost, setMaxCost] = useState(from?.maxCostPerCallUsd == null ? "" : String(from.maxCostPerCallUsd))
  // A new custom provider starts as 免费 / 自带额度, never "unknown" (that blocks every call). Edit shows what is saved.
  const fromBilling = from?.billing as Billing | "default" | undefined
  const [billing, setBilling] = useState<Billing | "default">(
    editing ? (fromBilling ?? "default") : initialKind === "mcp" ? (fromBilling === "paid" ? "paid" : "free") : "default",
  )

  const focus = target.mode === "edit" ? target.focus : undefined
  const [id, setId] = useState("")
  const [endpoint, setEndpoint] = useState(copy && copy.kind !== "mcp" ? (copy.endpoint ?? "") : "")
  // 更多设置 opens by itself when the 未开付费 badge sent the user here, or the key comes from an env var.
  const [moreOpen, setMoreOpen] = useState(keySource === "env" || (initialKind !== "mcp" && focus === "paid"))

  // Custom provider: an HTTP address by default; a local command, SSE and raw env / header pairs live under 高级设置.
  const copied = copy?.kind === "mcp" ? transportOf(copy.endpoint) : null
  const [transport, setTransport] = useState<"stdio" | "http" | "sse">(copied?.transport ?? "http")
  const [command, setCommand] = useState(copied?.command ?? "")
  const [args, setArgs] = useState("")
  const [url, setUrl] = useState(copied?.url ?? "")
  const [pairs, setPairs] = useState<Pair[]>([])
  const [showValues, setShowValues] = useState(false)
  /** Edit: saved env / header names to delete on save. */
  const [removed, setRemoved] = useState<string[]>([])
  const savedKey = editing?.kind === "mcp" ? savedKeyHeader(editing) : null
  const [keyHeader, setKeyHeader] = useState(savedKey?.name ?? DEFAULT_KEY_HEADER)
  const [keyHeaderOpen, setKeyHeaderOpen] = useState(keyHeader !== DEFAULT_KEY_HEADER)

  const [saving, setSaving] = useState(false)

  const label = info?.label ?? preset?.name ?? kind
  /** The custom provider talks HTTP / SSE (so it takes an API key header) rather than starting a local command. */
  const mcpHttp = isMcp && (editing ? !editing.endpoint?.startsWith("stdio") : transport !== "stdio")
  const cost = maxCost.trim() === "" ? NaN : Number(maxCost)
  /** A custom provider allows paid calls exactly when it is marked 付费工具; a platform has its own switch. */
  const paidOn = isMcp ? billing === "paid" : allowPaid
  const costInvalid = paidOn && !(Number.isFinite(cost) && cost >= 0)
  const mcpInvalid = isMcp && !editing && (transport === "stdio" ? !command.trim() : !url.trim())
  const urlInvalid = isMcp && !editing && transport !== "stdio" && url.trim() !== "" && !isHttpUrl(url.trim())
  const header = keyHeader.trim()
  const headerInvalid = mcpHttp && key.trim() !== "" && !HEADER_NAME_RE.test(header)
  // Renaming the saved key's header needs the key again (saved values are never read back).
  const headerNeedsKey = mcpHttp && Boolean(savedKey) && header !== savedKey?.name && !key.trim() && !clearKey
  const websiteInvalid = website.trim() !== "" && !isHttpUrl(website.trim())
  const notesInvalid = notes.trim().length > 200
  const invalid = costInvalid || mcpInvalid || urlInvalid || headerInvalid || headerNeedsKey || websiteInvalid || notesInvalid
  const fallbackName = isMcp && !editing ? mcpDefaultName(transport, url, command) : ""
  const suggestedId = preset ? freeId(isMcp && !editing ? slug(name) || slug(fallbackName) || preset.defaultId : preset.defaultId, existingIds) : ""
  const getKey = keyLink(kind, preset)

  function pickPreset(k: string) {
    if (!k || k === kind) return
    // Keep a name the user typed; replace the previous preset's default name.
    if (!name.trim() || name === defaultName(kind)) setName(defaultName(k))
    setKind(k)
    setKey("")
    setKeyEnv("")
    setBilling(k === "mcp" ? "free" : "default")
  }

  /** Custom provider: 免费 / 自带额度 or 付费工具. Paid allows paid calls, with a $0.05 cap to start from. */
  function chooseBilling(b: Billing) {
    setBilling(b)
    if (b === "paid" && maxCost.trim() === "") setMaxCost("0.05")
  }

  /**
   * Env vars (local command) or headers (HTTP), sent over stdin. The API key field becomes one header.
   * Add writes the whole set; edit changes only the names listed (null deletes one) and keeps the rest.
   */
  function secrets(): ProviderInput["secrets"] {
    const map: Record<string, string | null> = {}
    if (editing) for (const n of removed) map[n] = null
    for (const p of pairs) if (p.k.trim()) map[p.k.trim()] = p.v
    if (mcpHttp) {
      if (key.trim()) {
        if (savedKey && savedKey.name !== header) map[savedKey.name] = null
        map[header] = keyHeaderValue(header, key)
      } else if (clearKey && savedKey) map[savedKey.name] = null
    }
    if (!Object.keys(map).length) return undefined
    return mcpHttp ? { env: {}, headers: map } : { env: map, headers: {} }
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
    const n = name.trim() || fallbackName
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
      allowPaid: paidOn,
      maxCostUsd: paidOn ? cost : undefined,
      billing: isMcp ? billing : undefined,
      transport:
        isMcp && !editing
          ? transport === "stdio"
            ? { type: "stdio", command: command.trim(), args: args.split(/\s+/).filter(Boolean) }
            : { type: transport, url: url.trim() }
          : undefined,
      secrets: isMcp ? secrets() : undefined,
      secretsMerge: isMcp && editing ? true : undefined,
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

  const nameField = (
    <Field>
      <FieldLabel htmlFor="provider-name">供应商名称</FieldLabel>
      <Input
        id="provider-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={isMcp ? (fallbackName ? `选填，默认「${fallbackName}」` : "选填，默认用地址里的域名") : preset?.name}
      />
    </Field>
  )
  const notesField = (
    <Field data-invalid={notesInvalid || undefined}>
      <FieldLabel htmlFor="provider-notes">备注</FieldLabel>
      <Input id="provider-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="例如：公司专用账号" aria-invalid={notesInvalid || undefined} />
      {notesInvalid ? <FieldDescription>备注最多 200 个字。</FieldDescription> : null}
    </Field>
  )
  const websiteField = (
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
  )
  const keyChanged = (v: string) => {
    setKey(v)
    if (v) setClearKey(false)
  }

  /** Per-call cap input with the quick amounts. */
  const capField = (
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
      <FieldDescription>{costInvalid ? "请填写不小于 0 的金额。" : "单次调用价格超过这个数就会被拦截；价格未知的工具一律拦截。"}</FieldDescription>
    </Field>
  )

  const paidSection = (
    <FieldSet className="rounded-xl border bg-muted/30 p-4" data-testid="paid-section">
      <FieldLegend variant="label">付费上限</FieldLegend>
      <FieldLabel htmlFor="provider-allow-paid">
        <Field orientation="horizontal">
          <FieldContent>
            <FieldTitle>允许付费调用</FieldTitle>
            <FieldDescription>
              {kind === "treg" ? "Treg 的工具都按次付费，不开就一个也调不了。" : "默认关闭：只调用免费工具，不会扣费。"}
            </FieldDescription>
          </FieldContent>
          <Switch
            id="provider-allow-paid"
            checked={allowPaid}
            onCheckedChange={(on) => {
              setAllowPaid(on)
              if (on && maxCost.trim() === "") setMaxCost("0.05")
            }}
            autoFocus={focus === "paid"}
          />
        </Field>
      </FieldLabel>
      {allowPaid ? capField : null}
    </FieldSet>
  )

  /** One line on the 更多设置 trigger so a closed section still shows what is set. */
  const moreSummary = [
    !isMcp && allowPaid && Number.isFinite(cost) ? `付费 ≤ $${cost}/次` : null,
    !isMcp && !allowPaid ? "只用免费工具" : null,
    keySource === "env" ? "Key 来自环境变量" : null,
  ].filter(Boolean)

  const keyStorage = takesKey ? (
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
          <Input id="provider-key-env" value={keyEnv} onChange={(e) => setKeyEnv(e.target.value)} placeholder={preset?.keyEnv} spellCheck={false} />
          <FieldDescription>从「访达」或程序坞打开桌面应用时，读不到在终端里设置的环境变量。</FieldDescription>
        </Field>
      ) : null}
    </FieldSet>
  ) : null

  const idField = !editing ? (
    <Field>
      <FieldLabel htmlFor="provider-id">ID</FieldLabel>
      <Input id="provider-id" value={id} onChange={(e) => setId(e.target.value)} placeholder={suggestedId} spellCheck={false} />
      <FieldDescription>Agent 看到的工具名前缀，只能用小写字母、数字和连字符。</FieldDescription>
    </Field>
  ) : null

  const morePreset = MORE_PRESETS.includes(kind) ? kind : null

  return (
    <form onSubmit={submit} className="mx-auto flex max-w-3xl flex-col gap-0">
      <div className="space-y-5 rounded-2xl border bg-card p-6 shadow-xs">
        {!editing ? (
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div role="radiogroup" aria-label="预设供应商" className="flex flex-wrap gap-2">
                {PRESET_PILLS.filter((k) => presets.some((p) => p.kind === k)).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={kind === k}
                    aria-label={PRESET_INFO[k]?.label ?? k}
                    className={pill(kind === k)}
                    onClick={() => pickPreset(k)}
                  >
                    {k === "mcp" ? <PlusIcon className="size-4" /> : null}
                    {PILL_LABEL[k] ?? PRESET_INFO[k]?.label ?? k}
                  </button>
                ))}
                {morePreset ? (
                  <button type="button" role="radio" aria-checked className={pill(true)}>
                    {PRESET_INFO[morePreset]?.label ?? morePreset}
                  </button>
                ) : null}
              </div>
              <div className="ml-auto flex items-center gap-1">
                <ImportMcpDialog onImported={onClose}>
                  <Button type="button" variant="ghost" size="sm" className="text-muted-foreground">
                    <DownloadIcon />
                    导入已有 MCP
                  </Button>
                </ImportMcpDialog>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" className="text-muted-foreground">
                      更多预设 / 测试
                      <ChevronDownIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">官方 MCP 接入与离线测试</DropdownMenuLabel>
                    {MORE_PRESETS.filter((k) => presets.some((p) => p.kind === k)).map((k) => (
                      <DropdownMenuItem key={k} onSelect={() => pickPreset(k)}>
                        {PRESET_INFO[k]?.label ?? k}
                        {kind === k ? <CheckIcon className="ml-auto" /> : null}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <LightbulbIcon className="size-4 text-amber-500" />
              {isMcp
                ? "填地址，有 API Key 就一起填上，再选一下计费方式"
                : preset && !takesKey
                  ? "无需 API Key，直接添加即可"
                  : "只需填写 API Key，请求地址已预设"}
            </p>
            {copy ? <p className="text-sm text-muted-foreground">正在复制「{copy.name}」的设置。Key 不会被复制，请重新填写。</p> : null}
          </section>
        ) : null}

        {preset ? (
          <FieldGroup className="gap-5">
            <div className="flex items-center gap-3">
              <ProviderIcon kind={kind} name={name || fallbackName || label} />
              <div className="min-w-0">
                <div className="font-semibold">{label}</div>
                <p className="text-xs text-muted-foreground">{info?.description ?? preset.description}</p>
              </div>
            </div>

            {isMcp ? (
              editing ? (
                <Field>
                  <FieldLabel>连接方式</FieldLabel>
                  <div className="font-mono text-xs break-all text-muted-foreground">{editing.endpoint}</div>
                  <FieldDescription>地址和连接方式不能直接改，需要删除后重新添加。</FieldDescription>
                </Field>
              ) : transport === "stdio" ? (
                <Field>
                  <FieldLabel>连接方式</FieldLabel>
                  <FieldDescription>用本地命令启动，命令在下方「更多设置」里填写。</FieldDescription>
                </Field>
              ) : (
                <Field data-invalid={urlInvalid || undefined}>
                  <div className="flex items-baseline gap-2">
                    <FieldLabel htmlFor="mcp-url">地址</FieldLabel>
                    <span className="text-xs text-muted-foreground">必填</span>
                  </div>
                  <Input
                    id="mcp-url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com/mcp"
                    spellCheck={false}
                    autoFocus={!copy}
                    aria-invalid={urlInvalid || undefined}
                  />
                  <FieldDescription>
                    {urlInvalid
                      ? "请填写以 http:// 或 https:// 开头的地址。"
                      : transport === "sse"
                        ? "服务商文档里的 SSE 地址。"
                        : "服务商文档里的 MCP 地址，一般以 /mcp 结尾。"}
                  </FieldDescription>
                </Field>
              )
            ) : null}

            {mcpHttp ? (
              <Field data-invalid={headerInvalid || headerNeedsKey || undefined}>
                <div className="flex items-baseline gap-2">
                  <FieldLabel htmlFor="provider-key">API Key</FieldLabel>
                  <span className="text-xs text-muted-foreground">选填</span>
                </div>
                <KeyInput
                  value={key}
                  onChange={keyChanged}
                  show={showKey}
                  setShow={setShowKey}
                  placeholder={clearKey ? "保存后清除已保存的 Key" : savedKey ? `${savedText(savedKey.hint)}，留空保持不变` : "粘贴 API Key，没有就不填"}
                  autoFocus={focus === "key"}
                />
                <FieldDescription>
                  {savedKey && !clearKey ? (
                    <>
                      当前 Key {savedText(savedKey.hint)}。填写新 Key 会替换它。
                      <Button type="button" variant="link" size="xs" className="h-auto px-1" onClick={() => setClearKey(true)}>
                        清除已保存 Key
                      </Button>
                    </>
                  ) : (
                    <>
                      以请求头{" "}
                      <span className="font-mono text-xs">
                        {header.toLowerCase() === "authorization" ? `${header || DEFAULT_KEY_HEADER}: Bearer <Key>` : `${header}: <Key>`}
                      </span>{" "}
                      发送，只保存在本机。
                    </>
                  )}
                  <Button type="button" variant="link" size="xs" className="h-auto px-1" aria-expanded={keyHeaderOpen} onClick={() => setKeyHeaderOpen((o) => !o)}>
                    改请求头名称
                  </Button>
                </FieldDescription>
                {keyHeaderOpen ? (
                  <Field className="mt-1">
                    <FieldLabel htmlFor="mcp-key-header" className="text-xs font-normal">
                      请求头名称
                    </FieldLabel>
                    <Input
                      id="mcp-key-header"
                      value={keyHeader}
                      onChange={(e) => setKeyHeader(e.target.value)}
                      placeholder={DEFAULT_KEY_HEADER}
                      className="max-w-xs font-mono"
                      spellCheck={false}
                      aria-invalid={headerInvalid || headerNeedsKey || undefined}
                    />
                    <FieldDescription>
                      {headerInvalid
                        ? "请求头名称只能用字母、数字和 - 等符号，不能有空格。"
                        : headerNeedsKey
                          ? "改了请求头名称，请重新填写 Key。"
                          : "默认 Authorization，发送「Bearer Key」。服务商要求 X-API-Key 等其他名称时改这里，Key 原样发送，不加 Bearer。"}
                    </FieldDescription>
                  </Field>
                ) : null}
              </Field>
            ) : null}

            {isMcp ? <McpBilling billing={billing} onChoose={chooseBilling} focus={focus === "billing" || focus === "paid"} capField={capField} /> : null}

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
                <KeyInput
                  value={key}
                  onChange={keyChanged}
                  show={showKey}
                  setShow={setShowKey}
                  placeholder={clearKey ? "保存后清除已保存的 Key" : savedHint ? `已保存（${savedHint}），留空保持不变` : "粘贴 API Key"}
                  disabled={keySource === "env"}
                  autoFocus={target.mode === "edit" ? focus === "key" : Boolean(target.preset)}
                />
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

            <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
                  <ChevronDownIcon className={moreOpen ? "rotate-180 transition-transform" : "transition-transform"} />
                  更多设置（可选）
                  {!moreOpen && moreSummary.length ? <span className="text-xs font-normal">· {moreSummary.join(" · ")}</span> : null}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <FieldGroup className="gap-4 pt-3">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {nameField}
                    {notesField}
                  </div>
                  {websiteField}
                  {isMcp ? null : paidSection}
                  {idField}
                  {isMcp ? (
                    <McpAdvanced
                      editing={editing}
                      transport={transport}
                      setTransport={(t) => {
                        // Env vars and headers are different things: switching between a command and an address starts the pairs over.
                        if ((t === "stdio") !== (transport === "stdio")) setPairs([])
                        setTransport(t)
                      }}
                      command={command}
                      setCommand={setCommand}
                      args={args}
                      setArgs={setArgs}
                      pairs={pairs}
                      setPairs={setPairs}
                      showValues={showValues}
                      setShowValues={setShowValues}
                      saved={(mcpHttp ? editing?.upstreamHints?.headers : editing?.upstreamHints?.env)?.filter((h) => h.name !== savedKey?.name) ?? []}
                      removed={removed}
                      setRemoved={setRemoved}
                    />
                  ) : (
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
                  )}
                  {keyStorage}
                </FieldGroup>
              </CollapsibleContent>
            </Collapsible>
          </FieldGroup>
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">先在上面选一个预设供应商。</p>
        )}
      </div>

      <div className="sticky bottom-0 -mx-6 mt-4 flex justify-end gap-3 border-t bg-background/95 px-6 py-3 backdrop-blur">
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

/** Password field with an eye toggle that only reveals what is being typed (saved keys never reach the app). */
function KeyInput(p: {
  value: string
  onChange: (v: string) => void
  show: boolean
  setShow: (f: (s: boolean) => boolean) => void
  placeholder: string
  disabled?: boolean
  autoFocus?: boolean
}) {
  return (
    <InputGroup className="h-10">
      <InputGroupInput
        id="provider-key"
        type={p.show ? "text" : "password"}
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        placeholder={p.placeholder}
        disabled={p.disabled}
        autoFocus={p.autoFocus}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-1p-ignore
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" onClick={() => p.setShow((s) => !s)} aria-label={p.show ? "隐藏 Key" : "显示 Key"} disabled={!p.value}>
          {p.show ? <EyeOffIcon /> : <EyeIcon />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

/**
 * A custom provider's billing as two choices. MCP servers publish no prices, so the app cannot tell by itself;
 * an existing provider saved as "unknown" shows neither choice selected, with a note that its calls are blocked.
 */
function McpBilling({
  billing,
  onChoose,
  focus,
  capField,
}: {
  billing: Billing | "default"
  onChoose: (b: Billing) => void
  focus: boolean
  capField: ReactNode
}) {
  const value = billing === "free" || billing === "paid" ? billing : ""
  const choices = [
    ["free", "免费 / 自带额度", "服务本身免费，或用你自己账号里的额度"],
    ["paid", "付费工具（需设置上限）", "按次收费，超过单次上限的调用会被拦截"],
  ] as const
  return (
    <FieldSet>
      <FieldLegend variant="label">计费方式</FieldLegend>
      <RadioGroup value={value} onValueChange={(v) => onChoose(v as Billing)} className="grid gap-2 sm:grid-cols-2">
        {choices.map(([v, title, desc], i) => (
          <FieldLabel key={v} htmlFor={`mcp-billing-${v}`}>
            <Field orientation="horizontal">
              <RadioGroupItem value={v} id={`mcp-billing-${v}`} autoFocus={focus && i === 0} />
              <FieldContent>
                <FieldTitle>{title}</FieldTitle>
                <FieldDescription className="text-xs">{desc}</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      {value === "" ? (
        <FieldDescription className="text-amber-700 dark:text-amber-400">当前计费未知，所有调用都会被拦截。选一个后保存即可。</FieldDescription>
      ) : null}
      {value === "paid" ? (
        <>
          {capField}
          <FieldDescription className="text-xs">MCP 服务一般不公布单价，没有单价的付费调用仍会被拦截。用自己额度的服务请选「免费 / 自带额度」。</FieldDescription>
        </>
      ) : null}
    </FieldSet>
  )
}

/** 更多设置 of a custom provider: local command / SSE instead of an HTTP address, and raw env var or header pairs. */
function McpAdvanced(p: {
  editing: ProviderStatus | null
  transport: "stdio" | "http" | "sse"
  setTransport: (t: "stdio" | "http" | "sse") => void
  command: string
  setCommand: (s: string) => void
  args: string
  setArgs: (s: string) => void
  pairs: Pair[]
  setPairs: (p: Pair[]) => void
  showValues: boolean
  setShowValues: (b: boolean) => void
  /** Edit: saved names (besides the API key) with their masked tails. */
  saved: SecretHint[]
  removed: string[]
  setRemoved: (r: string[]) => void
}) {
  const stdio = p.editing ? Boolean(p.editing.endpoint?.startsWith("stdio")) : p.transport === "stdio"
  const what = stdio ? "环境变量" : "请求头"
  return (
    <>
      {p.editing ? null : (
        <FieldSet>
          <FieldLegend variant="label">连接方式</FieldLegend>
          <ToggleGroup type="single" variant="outline" size="sm" value={p.transport} onValueChange={(v) => v && p.setTransport(v as "stdio")}>
            <ToggleGroupItem value="http">HTTP 地址</ToggleGroupItem>
            <ToggleGroupItem value="sse">SSE 地址</ToggleGroupItem>
            <ToggleGroupItem value="stdio">本地命令</ToggleGroupItem>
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
            <FieldDescription>大多数服务用 HTTP 地址；文档写明 SSE 时再选 SSE。地址填在上方。</FieldDescription>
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
        {p.saved.map((h) => {
          const gone = p.removed.includes(h.name)
          return (
            <div key={h.name} className="flex items-center gap-2 text-sm">
              <span className={cn("w-2/5 truncate font-mono", gone && "text-muted-foreground line-through")}>{h.name}</span>
              <span className={cn("flex-1 text-muted-foreground", gone && "line-through")}>{savedText(h.hint)}</span>
              {gone ? (
                <Button type="button" variant="ghost" size="xs" onClick={() => p.setRemoved(p.removed.filter((n) => n !== h.name))}>
                  撤销
                </Button>
              ) : (
                <Button type="button" variant="ghost" size="icon" aria-label={`删除 ${h.name}`} onClick={() => p.setRemoved([...p.removed, h.name])}>
                  <XIcon />
                </Button>
              )}
            </div>
          )
        })}
        {p.pairs.map((pair, i) => (
          <div key={i} className="flex gap-2">
            <Input
              aria-label={`${what}名`}
              value={pair.k}
              onChange={(e) => p.setPairs(p.pairs.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))}
              placeholder={stdio ? "API_KEY" : "X-Custom-Header"}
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
          {p.editing
            ? `已保存的${what}只显示末 4 位。新填的会添加或替换同名项，其他已保存的保持不变。`
            : stdio
              ? "本地命令的 Key 一般放在环境变量里。值只保存在本机，不写进配置文件。"
              : "API Key 填在上方即可，这里只在服务还要别的请求头时用。值只保存在本机，不写进配置文件。"}
        </FieldDescription>
      </FieldSet>
    </>
  )
}
