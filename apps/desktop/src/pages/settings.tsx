import { useRef, useState, type ChangeEvent } from "react"
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, DownloadIcon, UploadIcon } from "lucide-react"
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
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, type ConfigImportResult, type ProviderStatus, type Strategy } from "@/lib/api"
import { STRATEGY_INFO, exportFileName, importErrorText } from "@/lib/labels"
import { shortPath } from "@/lib/paths"

const ATTEMPTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

/** Saved order first, then providers not in it yet, in the order they were added. Unknown ids are dropped. */
export function displayOrder(saved: string[], providers: Pick<ProviderStatus, "id">[]): string[] {
  const ids = providers.map((p) => p.id)
  return [...saved.filter((id) => ids.includes(id)), ...ids.filter((id) => !saved.includes(id))]
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

export function StrategyForm() {
  const q = useCli(["strategy"], api.strategy)
  const prov = useCli(["providers"], api.providers)
  const [picked, setPicked] = useState<Strategy | null>(null)
  const [attempts, setAttempts] = useState<number | null>(null)
  const [moved, setMoved] = useState<string[] | null>(null)
  const [saving, setSaving] = useState(false)

  const value = picked ?? q.data?.strategy ?? "free-first"
  const maxAttempts = attempts ?? q.data?.maxAttempts ?? 3
  const saved = q.data?.providerOrder ?? []
  const initial = displayOrder(saved, prov.data ?? [])
  const order = moved ?? initial
  const orderChanged = moved != null && !sameList(moved, initial)
  // Under manual, providers left out of the saved order are not used; saving writes the full list.
  const unsaved = saved.length ? order.filter((id) => !saved.includes(id)) : value === "manual" ? order : []
  const dirty = value !== q.data?.strategy || maxAttempts !== q.data?.maxAttempts || orderChanged || (value === "manual" && unsaved.length > 0)
  const manual = value === "manual"
  const name = (id: string) => prov.data?.find((p) => p.id === id)?.name ?? id

  function move(i: number, d: -1 | 1) {
    const next = [...order]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    setMoved(next)
  }

  async function save() {
    setSaving(true)
    try {
      const writeOrder = orderChanged || (manual && unsaved.length > 0)
      await api.setStrategy({
        strategy: value !== q.data?.strategy ? value : undefined,
        maxAttempts: maxAttempts !== q.data?.maxAttempts ? maxAttempts : undefined,
        providerOrder: writeOrder ? order : undefined,
      })
      toast.success(`路由设置已保存：「${STRATEGY_INFO[value].label}」`, {
        description: `最多尝试 ${maxAttempts} 个供应商${writeOrder ? `，顺序 ${order.map(name).join(" → ")}` : ""}`,
      })
      await q.reload()
      setPicked(null)
      setAttempts(null)
      setMoved(null)
    } catch (e) {
      toast.error("保存失败", { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  async function resetOrder() {
    setSaving(true)
    try {
      await api.setStrategy({ providerOrder: [] })
      toast.success("已恢复为添加顺序")
      await q.reload()
      setMoved(null)
    } catch (e) {
      toast.error("保存失败", { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
      <div className="space-y-6">
        <RadioGroup value={value} onValueChange={(v) => setPicked(v as Strategy)} className="grid gap-3 sm:grid-cols-2">
          {(q.data?.strategies ?? (Object.keys(STRATEGY_INFO) as Strategy[])).map((s) => (
            <FieldLabel key={s} htmlFor={`strategy-${s}`}>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldTitle>
                    {STRATEGY_INFO[s]?.label ?? s}
                    {q.data?.strategy === s ? <Badge variant="secondary">当前</Badge> : null}
                  </FieldTitle>
                  <FieldDescription>{STRATEGY_INFO[s]?.description}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={s} id={`strategy-${s}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>

        <section className="space-y-3" aria-label="供应商顺序">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="space-y-1">
              <div className="text-sm font-medium">
                供应商顺序 {manual ? <Badge>手动顺序按这里依次尝试</Badge> : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {manual
                  ? "从上到下依次尝试；不在列表里的供应商不会被使用。"
                  : "其他策略里，价格相同的工具按这个顺序选。"}
              </p>
            </div>
            {saved.length ? (
              <Button variant="ghost" size="sm" onClick={resetOrder} disabled={saving}>
                恢复为添加顺序
              </Button>
            ) : null}
          </div>
          {prov.data && order.length === 0 ? <p className="text-sm text-muted-foreground">还没有供应商，先在「供应商」页添加。</p> : null}
          <ItemGroup className={manual ? "gap-2 rounded-xl ring-2 ring-primary/40 p-2" : "gap-2"}>
            {order.map((id, i) => (
              <Item key={id} variant={manual ? "outline" : "muted"} size="xs">
                <span className="w-5 text-center text-sm text-muted-foreground tabular-nums">{i + 1}</span>
                <ItemContent>
                  <ItemTitle>
                    {name(id)}
                    {manual && unsaved.includes(id) ? <Badge variant="outline">保存后加入</Badge> : null}
                  </ItemTitle>
                  {name(id) !== id ? <ItemDescription className="font-mono text-xs">{id}</ItemDescription> : null}
                </ItemContent>
                <ItemActions>
                  <Button variant="ghost" size="icon-sm" aria-label={`上移 ${name(id)}`} disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`下移 ${name(id)}`}
                    disabled={i === order.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        </section>

        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <FieldLabel htmlFor="max-attempts">一次调用最多尝试</FieldLabel>
            <Select value={String(maxAttempts)} onValueChange={(v) => setAttempts(Number(v))}>
              <SelectTrigger id="max-attempts" className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ATTEMPTS.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n} 个供应商
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">前一个失败时自动换下一个。会产生副作用的工具（比如发消息）只尝试 1 次，避免重复执行。</p>
        </div>

        <Button onClick={save} disabled={saving || !dirty}>
          {saving ? <Spinner /> : null}
          保存路由设置
        </Button>
      </div>
    </QueryState>
  )
}

function diffLines(r: ConfigImportResult): string[] {
  const d = r.diff
  return [
    d.providersAdded.length ? `新增供应商：${d.providersAdded.join("、")}` : "",
    d.providersRemoved.length ? `删除供应商：${d.providersRemoved.join("、")}` : "",
    d.providersChanged.length ? `修改供应商：${d.providersChanged.join("、")}` : "",
    d.routingChanged ? "路由策略或供应商顺序会改变" : "",
    d.budgetChanged ? "预算上限会改变" : "",
  ].filter(Boolean)
}

/** Export config.json without keys to Downloads; import one with a diff preview (the CLI backs up the current one first). */
export function ConfigTransfer({ onImported }: { onImported: () => void }) {
  const file = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  const [pending, setPending] = useState<{ name: string; text: string; preview: ConfigImportResult } | null>(null)
  const [importing, setImporting] = useState(false)

  async function exportConfig() {
    setExporting(true)
    try {
      const path = await api.saveConfigExport(exportFileName())
      toast.success("配置已导出", { description: `${shortPath(path)}。文件里没有 Key，换电脑后需要重新填写。` })
    } catch (e) {
      toast.error("导出失败", { description: errorText(e) })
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
        toast.info("和当前配置完全一样，不需要导入")
        return
      }
      setPending({ name: f.name, text, preview })
    } catch (err) {
      toast.error("没法导入这个文件", { description: importErrorText(errorText(err)) })
    }
  }

  async function confirmImport() {
    if (!pending) return
    setImporting(true)
    try {
      const r = await api.configImport(pending.text, false)
      toast.success("配置已导入", {
        description: [
          r.backup ? `原来的配置已备份到 ${shortPath(r.backup)}。` : "",
          r.missingKeys.length ? `这些供应商需要重新填写 Key：${r.missingKeys.join("、")}。` : "",
        ]
          .filter(Boolean)
          .join(""),
      })
      setPending(null)
      onImported()
    } catch (err) {
      toast.error("导入失败", { description: importErrorText(errorText(err)) })
    } finally {
      setImporting(false)
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={exportConfig} disabled={exporting}>
          {exporting ? <Spinner /> : <DownloadIcon />}
          导出配置
        </Button>
        <Button variant="outline" onClick={() => file.current?.click()}>
          <UploadIcon />
          从文件导入…
        </Button>
        <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={pick} aria-label="选择配置文件" />
      </div>
      <AlertDialog open={pending != null} onOpenChange={(o) => (o ? null : setPending(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>用「{pending?.name}」替换当前配置？</AlertDialogTitle>
            <AlertDialogDescription>导入后会有这些变化。当前配置会先自动备份（保留最近 10 份），已保存的 Key 不受影响。</AlertDialogDescription>
          </AlertDialogHeader>
          {pending ? (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {diffLines(pending.preview).map((l) => (
                <li key={l}>{l}</li>
              ))}
              {diffLines(pending.preview).length === 0 ? <li>只有细节不同（例如工具开关或说明文字）</li> : null}
              {pending.preview.missingKeys.length ? (
                <li className="text-muted-foreground">导入后需要重新填写 Key：{pending.preview.missingKeys.join("、")}</li>
              ) : null}
            </ul>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmImport} disabled={importing}>
              {importing ? <Spinner /> : null}
              导入
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export function SettingsPage() {
  const budget = useCli(["budget"], api.budget)
  const strategy = useCli(["strategy"], api.strategy)
  const providers = useCli(["providers"], api.providers)
  const bridge = useCli(["bridge"], api.bridgeInfo)
  const { theme, setTheme } = useTheme()
  const [clearing, setClearing] = useState(false)
  const [diagOpen, setDiagOpen] = useState(false)
  const b = budget.data
  const hasLimits = b != null && (b.maxTotalUsd != null || b.maxPerCallUsd != null)

  async function clearLimits() {
    try {
      await api.clearBudget()
      toast.success("已清空所有全局上限", { description: "各供应商自己的单次上限不变；价格未知的付费调用仍会被拦截。" })
      await budget.reload()
    } catch (e) {
      toast.error("清空失败", { description: errorText(e) })
    } finally {
      setClearing(false)
    }
  }

  return (
    <Page title="设置" description="路由策略、预算、配置备份和外观。修改直接写入 Every Free API 的配置文件。">
      <Card>
        <CardHeader>
          <CardTitle>路由</CardTitle>
          <CardDescription>Agent 调用标准能力时，按这里的策略和顺序在多个供应商之间选择。</CardDescription>
        </CardHeader>
        <CardContent>
          <StrategyForm />
        </CardContent>
      </Card>
      <Card id="budget">
        <CardHeader>
          <CardTitle>预算</CardTitle>
          <CardDescription>超出上限的付费调用会被拦下。价格未知的付费调用总会被拦下，和这里的设置无关。</CardDescription>
          <CardAction>
            <Button variant="ghost" size="sm" onClick={() => setClearing(true)} disabled={!hasLimits}>
              清空所有上限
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
            <AlertDialogTitle>清空所有全局上限？</AlertDialogTitle>
            <AlertDialogDescription>
              总预算和全局单次上限都会删除，统计周期恢复为每月。之后只受各供应商自己的单次上限约束。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={clearLimits}>
              清空
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Card>
        <CardHeader>
          <CardTitle>导入与导出配置</CardTitle>
          <CardDescription>
            导出的文件保存在「下载」文件夹，包含供应商、路由和预算设置，不含任何 Key。导入前会先显示变化，并自动备份当前配置。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ConfigTransfer
            onImported={() => {
              void budget.reload()
              void strategy.reload()
              void providers.reload()
            }}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>外观</CardTitle>
        </CardHeader>
        <CardContent>
          <ToggleGroup type="single" variant="outline" value={theme} onValueChange={(v) => v && setTheme(v as typeof theme)}>
            <ToggleGroupItem value="light">浅色</ToggleGroupItem>
            <ToggleGroupItem value="dark">深色</ToggleGroupItem>
            <ToggleGroupItem value="system">跟随系统</ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
      </Card>
      {bridge.data ? (
        <Collapsible open={diagOpen} onOpenChange={setDiagOpen}>
          <Card>
            <CardHeader>
              <CardTitle>开发者与诊断信息</CardTitle>
              <CardDescription>排查问题时才需要看。</CardDescription>
              <CardAction>
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="sm">
                    {diagOpen ? "收起" : "展开"}
                    <ChevronDownIcon className={diagOpen ? "rotate-180 transition-transform" : "transition-transform"} />
                  </Button>
                </CollapsibleTrigger>
              </CardAction>
            </CardHeader>
            <CollapsibleContent>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {bridge.data.mode === "standalone"
                    ? "桌面应用调用随应用附带的 CLI（内置 Node，无需另装），读取和修改配置（every-free-api … --json）。"
                    : "开发模式：桌面应用通过仓库里的 CLI 读取和修改配置（node dist/cli/index.js … --json）。"}
                </p>
                <div className="space-y-1 font-mono text-xs text-muted-foreground">
                  {bridge.data.node ? <div>node: {bridge.data.node}</div> : null}
                  <div>
                    cli: {bridge.data.cli} {bridge.data.cli_exists ? "" : "（不存在，请先在仓库根目录 npm run build）"}
                  </div>
                  {bridge.data.stable_binary ? <div>客户端启动的副本: {bridge.data.stable_binary}</div> : null}
                  <div>EVERY_FREE_API_HOME: {bridge.data.data_dir ?? "~/.every-free-api（默认）"}</div>
                  <div>CLAUDE_CONFIG_DIR: {bridge.data.claude_config_dir ?? "~（默认）"}</div>
                  <div>CODEX_HOME: {bridge.data.codex_home ?? "~/.codex（默认）"}</div>
                  <div>PI_CODING_AGENT_DIR: {bridge.data.pi_dir ?? "~/.pi/agent（默认）"}</div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => api.openDataDir().catch((e) => toast.error("打不开数据目录", { description: errorText(e) }))}
                >
                  在访达中打开数据目录
                </Button>
              </CardContent>
            </CollapsibleContent>
          </Card>
        </Collapsible>
      ) : null}
    </Page>
  )
}
