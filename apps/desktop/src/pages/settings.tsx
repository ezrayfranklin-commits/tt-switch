import { useRef, useState, type ChangeEvent } from "react"
import { ChevronDownIcon, DownloadIcon, GripVerticalIcon, UploadIcon } from "lucide-react"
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
 * Strategy only. The provider order is set by dragging cards on the home page; under 手动顺序 the form just says so
 * and, when no order is saved yet, writes the current one on save (providers missing from it would not be used).
 */
export function StrategyForm() {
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
      toast.success(`路由策略已保存：「${STRATEGY_INFO[value].label}」`, {
        description: unsaved.length ? `顺序 ${order.map(name).join(" → ")}` : undefined,
      })
      await q.reload()
      setPicked(null)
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
    } catch (e) {
      toast.error("保存失败", { description: errorText(e) })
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
                    {q.data?.strategy === s ? <Badge variant="secondary">当前</Badge> : null}
                  </FieldTitle>
                  <FieldDescription className="text-xs">{STRATEGY_INFO[s]?.description}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={s} id={`strategy-${s}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="供应商顺序" role="note">
          <span className="inline-flex items-center gap-1.5">
            <GripVerticalIcon className="size-3.5" />
            {manual ? "手动顺序：按首页卡片从上到下依次尝试，在首页拖动卡片调整。" : "供应商顺序在首页拖动卡片调整，价格相同时排在前面的优先。"}
          </span>
          {unsaved.length ? <Badge variant="outline">保存后按当前 {order.length} 家的顺序写入</Badge> : null}
          {saved.length ? (
            <Button variant="link" size="xs" className="h-auto px-0" onClick={resetOrder} disabled={saving}>
              恢复为添加顺序
            </Button>
          ) : null}
        </div>

        <Button onClick={save} disabled={saving || !dirty}>
          {saving ? <Spinner /> : null}
          保存路由策略
        </Button>
      </div>
    </QueryState>
  )
}

/** How many providers one call may try. Saves on change. */
function AttemptsField() {
  const q = useCli(["strategy"], api.strategy)
  const [saving, setSaving] = useState(false)
  const value = q.data?.maxAttempts ?? 3

  async function change(n: number) {
    setSaving(true)
    try {
      await api.setStrategy({ maxAttempts: n })
      toast.success(`一次调用最多尝试 ${n} 个供应商`)
      await q.reload()
    } catch (e) {
      toast.error("保存失败", { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3">
        <FieldLabel htmlFor="max-attempts">一次调用最多尝试</FieldLabel>
        <Select value={String(value)} onValueChange={(v) => change(Number(v))} disabled={saving || !q.data}>
          <SelectTrigger id="max-attempts" className="w-32" size="sm">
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
        {saving ? <Spinner /> : null}
      </div>
      <p className="text-xs text-muted-foreground">前一个失败时自动换下一个。会产生副作用的工具（比如发消息）只尝试 1 次，避免重复执行。</p>
    </div>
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
  const [advancedOpen, setAdvancedOpen] = useState(false)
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
          <CardTitle>路由策略</CardTitle>
          <CardDescription>同时开着多家供应商时，Agent 的每次调用按这里选一家。</CardDescription>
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
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-medium">配置文件</div>
              <p className="text-xs text-muted-foreground">导出到「下载」文件夹，不含任何 Key；导入前先显示变化，并自动备份当前配置。</p>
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
            <div className="text-sm font-medium">外观</div>
            <ToggleGroup type="single" variant="outline" size="sm" value={theme} onValueChange={(v) => v && setTheme(v as typeof theme)}>
              <ToggleGroupItem value="light">浅色</ToggleGroupItem>
              <ToggleGroupItem value="dark">深色</ToggleGroupItem>
              <ToggleGroupItem value="system">跟随系统</ToggleGroupItem>
            </ToggleGroup>
          </div>
        </CardContent>
      </Card>
      <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <Card>
          <CardHeader>
            <CardTitle>高级设置</CardTitle>
            <CardDescription>重试次数和诊断信息，一般不用改。</CardDescription>
            <CardAction>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm">
                  {advancedOpen ? "收起" : "展开"}
                  <ChevronDownIcon className={advancedOpen ? "rotate-180 transition-transform" : "transition-transform"} />
                </Button>
              </CollapsibleTrigger>
            </CardAction>
          </CardHeader>
          <CollapsibleContent>
            <CardContent className="space-y-5">
              <AttemptsField />
              {bridge.data ? (
                <section className="space-y-2 border-t pt-4" aria-label="开发者与诊断信息">
                  <div className="text-sm font-medium">开发者与诊断信息</div>
                  <p className="text-xs text-muted-foreground">
                    {bridge.data.mode === "standalone"
                      ? "桌面应用调用随应用附带的 CLI（内置 Node，无需另装），读取和修改配置（every-free-api … --json）。"
                      : "开发模式：桌面应用通过仓库里的 CLI 读取和修改配置（node dist/cli/index.js … --json）。"}
                  </p>
                  <div className="space-y-1 font-mono text-xs break-all text-muted-foreground">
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
                </section>
              ) : null}
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </Page>
  )
}
