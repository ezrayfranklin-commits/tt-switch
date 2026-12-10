import { useState, type FormEvent } from "react"
import { ChevronDownIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon, InfoIcon, PlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { QueryState } from "@/components/page"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, type Billing, type ProviderInput, type ProviderPreset, type ProviderStatus } from "@/lib/api"
import { PRESET_GROUPS, PRESET_INFO, QUICK_CAPS_USD } from "@/lib/labels"

export type ProviderDialogTarget =
  | { mode: "add"; preset?: string }
  | { mode: "edit"; provider: ProviderStatus; focus?: "key" | "paid" }

type Props = {
  /** null: closed. */
  target: ProviderDialogTarget | null
  onClose: () => void
  /** Called after a successful save; `added` is true for a new provider. */
  onSaved: (p: ProviderStatus, added: boolean) => void
  existingIds: string[]
}

/** Add or edit a provider. The key only ever leaves through api.addProvider / updateProvider (stdin). */
export function ProviderDialog({ target, onClose, onSaved, existingIds }: Props) {
  const presets = useCli(["presets"], api.presets, { enabled: target != null })
  const key =
    target == null ? "closed" : target.mode === "add" ? `add:${target.preset ?? ""}` : `edit:${target.provider.id}:${target.focus ?? ""}`
  return (
    <Dialog open={target != null} onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className="sm:max-w-xl">
        {target ? (
          <QueryState loading={presets.loading} error={presets.error} hasData={presets.data != null}>
            {presets.data ? (
              <ProviderForm key={key} target={target} presets={presets.data} existingIds={existingIds} onSaved={onSaved} onClose={onClose} />
            ) : null}
          </QueryState>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

type Pair = { k: string; v: string }

function freeId(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base}-${n}`)) n++
  return `${base}-${n}`
}

function ProviderForm({
  target,
  presets,
  existingIds,
  onSaved,
  onClose,
}: {
  target: ProviderDialogTarget
  presets: ProviderPreset[]
  existingIds: string[]
  onSaved: Props["onSaved"]
  onClose: () => void
}) {
  const editing = target.mode === "edit" ? target.provider : null
  const [kind, setKind] = useState<string>(editing?.kind ?? (target.mode === "add" ? (target.preset ?? "") : ""))
  const preset = presets.find((p) => p.kind === kind)
  const info = PRESET_INFO[kind]
  const takesKey = Boolean(preset?.keyEnv)
  const isMcp = kind === "mcp"

  const [key, setKey] = useState("")
  const [showKey, setShowKey] = useState(false)
  const [clearKey, setClearKey] = useState(false)
  const [keySource, setKeySource] = useState<"store" | "env">(editing?.keySource === "env" && editing.hasKey ? "env" : "store")
  const [keyEnv, setKeyEnv] = useState(editing?.keyEnvName ?? "")

  const [allowPaid, setAllowPaid] = useState(editing?.paidAllowed ?? false)
  const [maxCost, setMaxCost] = useState(editing?.maxCostPerCallUsd == null ? "" : String(editing.maxCostPerCallUsd))
  const [billing, setBilling] = useState<Billing | "default">((editing?.billing as Billing | "default" | undefined) ?? "unknown")

  const [name, setName] = useState("")
  const [id, setId] = useState("")
  const [endpoint, setEndpoint] = useState("")
  const [advancedOpen, setAdvancedOpen] = useState(keySource === "env")

  const [transport, setTransport] = useState<"stdio" | "http" | "sse">("stdio")
  const [command, setCommand] = useState("")
  const [args, setArgs] = useState("")
  const [url, setUrl] = useState("")
  const [pairs, setPairs] = useState<Pair[]>([])
  const [showValues, setShowValues] = useState(false)

  const [saving, setSaving] = useState(false)

  const label = info?.label ?? preset?.name ?? kind
  const cost = maxCost.trim() === "" ? NaN : Number(maxCost)
  const costInvalid = allowPaid && !(Number.isFinite(cost) && cost >= 0)
  const mcpInvalid = isMcp && !editing && (transport === "stdio" ? !command.trim() : !url.trim())
  const suggestedId = preset ? freeId(preset.defaultId, existingIds) : ""

  function pickPreset(k: string) {
    if (!k) return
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

  function input(): ProviderInput {
    const envName = keyEnv.trim() || preset?.keyEnv || ""
    let keyMode: ProviderInput["keyMode"] = editing ? "keep" : "none"
    if (takesKey) {
      if (clearKey) keyMode = "clear"
      else if (keySource === "env" && (!editing || editing.keySource !== "env" || envName !== editing.keyEnvName)) keyMode = "env"
      else if (keySource === "store" && key.trim()) keyMode = "store"
    }
    return {
      preset: kind,
      id: editing ? undefined : id.trim() || (suggestedId !== preset?.defaultId ? suggestedId : undefined),
      name: name.trim() || undefined,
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
    if (!preset || costInvalid || mcpInvalid) return
    setSaving(true)
    try {
      const p = editing ? await api.updateProvider(editing.id, input()) : await api.addProvider(input())
      setKey("")
      toast.success(editing ? `已保存 ${p.name}` : `已添加 ${p.name}`)
      onSaved(p, !editing)
      onClose()
    } catch (err) {
      toast.error("保存失败", { description: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>{editing ? `编辑 ${editing.name}` : "添加供应商"}</DialogTitle>
        <DialogDescription>
          {editing ? `${editing.id} · ${label}` : "先选一个平台。连接测试和余额查询都不花钱，付费调用默认关闭。"}
        </DialogDescription>
      </DialogHeader>
      <ScrollArea className="max-h-[65vh] pr-3">
        <FieldGroup className="gap-5 pb-1">
          {!editing ? (
            <FieldSet>
              <FieldLegend variant="label">选择预设</FieldLegend>
              {PRESET_GROUPS.map((g) => (
                <div key={g.label} className="space-y-1.5">
                  <div className="text-xs text-muted-foreground">{g.label}</div>
                  <ToggleGroup type="single" variant="outline" size="sm" value={kind} onValueChange={pickPreset} className="flex-wrap">
                    {g.kinds
                      .filter((k) => presets.some((p) => p.kind === k))
                      .map((k) => (
                        <ToggleGroupItem key={k} value={k} aria-label={PRESET_INFO[k]?.label ?? k}>
                          {PRESET_INFO[k]?.label ?? k}
                        </ToggleGroupItem>
                      ))}
                  </ToggleGroup>
                </div>
              ))}
            </FieldSet>
          ) : null}

          {preset ? (
            <>
              <Alert>
                <InfoIcon />
                <AlertDescription>{info?.description ?? preset.description}</AlertDescription>
              </Alert>

              {takesKey ? (
                <Field data-invalid={undefined}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="provider-key">API Key</FieldLabel>
                    {preset.signupUrl ? (
                      <Button asChild variant="link" size="xs" className="h-auto px-0">
                        <a href={preset.signupUrl} target="_blank" rel="noreferrer">
                          去 {label} 获取 Key
                          <ExternalLinkIcon />
                        </a>
                      </Button>
                    ) : null}
                  </div>
                  <InputGroup>
                    <InputGroupInput
                      id="provider-key"
                      type={showKey ? "text" : "password"}
                      value={key}
                      onChange={(e) => {
                        setKey(e.target.value)
                        if (e.target.value) setClearKey(false)
                      }}
                      placeholder={
                        clearKey
                          ? "保存后清除已保存的 Key"
                          : editing?.keyHint && editing.keySource === "store"
                            ? `已保存（${editing.keyHint}），留空保持不变`
                            : "粘贴 API Key"
                      }
                      disabled={keySource === "env"}
                      autoFocus={target.mode === "edit" && target.focus === "key"}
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
                    {keySource === "env"
                      ? `从环境变量 ${keyEnv.trim() || preset.keyEnv} 读取，不保存到本机文件。`
                      : "只保存在本机 ~/.every-free-api/secrets.json（仅你的账户可读），界面只显示末 4 位。"}
                    {editing?.keySource === "store" && editing.keyHint && !clearKey ? (
                      <Button type="button" variant="link" size="xs" className="h-auto px-1" onClick={() => setClearKey(true)}>
                        清除已保存 Key
                      </Button>
                    ) : null}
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

              <FieldSet>
                <FieldLegend variant="label">付费调用</FieldLegend>
                <FieldLabel htmlFor="provider-allow-paid">
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldTitle>允许付费调用</FieldTitle>
                      <FieldDescription>关闭时只调用免费工具，不会扣费。</FieldDescription>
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
                    <Field>
                      <FieldLabel htmlFor="provider-name">显示名称</FieldLabel>
                      <Input id="provider-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={editing?.name ?? preset.name} />
                    </Field>
                    {!editing ? (
                      <Field>
                        <FieldLabel htmlFor="provider-id">ID</FieldLabel>
                        <Input id="provider-id" value={id} onChange={(e) => setId(e.target.value)} placeholder={suggestedId} spellCheck={false} />
                        <FieldDescription>Agent 看到的工具名前缀，只能用小写字母、数字和连字符。</FieldDescription>
                      </Field>
                    ) : null}
                    {!isMcp ? (
                      <Field>
                        <FieldLabel htmlFor="provider-endpoint">接口地址</FieldLabel>
                        <Input
                          id="provider-endpoint"
                          value={endpoint}
                          onChange={(e) => setEndpoint(e.target.value)}
                          placeholder={editing?.endpoint ?? preset.endpoint ?? ""}
                          spellCheck={false}
                        />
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
                            <Input
                              id="provider-key-env"
                              value={keyEnv}
                              onChange={(e) => setKeyEnv(e.target.value)}
                              placeholder={preset.keyEnv}
                              spellCheck={false}
                            />
                            <FieldDescription>从「访达」或程序坞打开桌面应用时，读不到在终端里设置的环境变量。</FieldDescription>
                          </Field>
                        ) : null}
                      </FieldSet>
                    ) : null}
                  </FieldGroup>
                </CollapsibleContent>
              </Collapsible>
            </>
          ) : null}
        </FieldGroup>
      </ScrollArea>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="submit" disabled={!preset || saving || costInvalid || mcpInvalid}>
          {saving ? <Spinner /> : null}
          {editing ? "保存" : "保存并测试"}
        </Button>
      </DialogFooter>
    </form>
  )
}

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
          {p.editing
            ? `已保存的${what}不会显示。在这里填写后，保存时会整体替换；不填则保持不变。`
            : `值只保存在本机 secrets.json，不写进配置文件。`}
        </FieldDescription>
      </FieldSet>
    </>
  )
}
