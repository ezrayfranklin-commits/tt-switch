import { useState } from "react"
import { toast } from "sonner"

import { BudgetForm } from "@/components/budget-form"
import { Page, QueryState } from "@/components/page"
import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, type Strategy } from "@/lib/api"
import { STRATEGY_INFO } from "@/lib/labels"

export function StrategyForm() {
  const q = useCli(["strategy"], api.strategy)
  const [picked, setPicked] = useState<Strategy | null>(null)
  const value = picked ?? q.data?.strategy ?? "free-first"
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      await api.setStrategy({ strategy: value })
      toast.success(`默认策略已改为「${STRATEGY_INFO[value].label}」`)
      await q.reload()
      setPicked(null)
    } catch (e) {
      toast.error("保存失败", { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
      <div className="space-y-4">
        <RadioGroup value={value} onValueChange={(v) => setPicked(v as Strategy)} className="grid gap-3 sm:grid-cols-2">
          {(q.data?.strategies ?? (Object.keys(STRATEGY_INFO) as Strategy[])).map((s) => (
            <FieldLabel key={s} htmlFor={`strategy-${s}`}>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldTitle>
                    {STRATEGY_INFO[s]?.label ?? s}
                    <span className="font-mono text-xs text-muted-foreground">{s}</span>
                    {q.data?.strategy === s ? <Badge variant="secondary">当前</Badge> : null}
                  </FieldTitle>
                  <FieldDescription>{STRATEGY_INFO[s]?.description}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={s} id={`strategy-${s}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={saving || value === q.data?.strategy}>
            {saving ? <Spinner /> : null}
            保存策略
          </Button>
          <span className="text-xs text-muted-foreground">
            单次能力调用最多尝试 {q.data?.maxAttempts ?? 3} 个供应商
            {q.data?.providerOrder.length ? `，供应商顺序：${q.data.providerOrder.join(" → ")}` : ""}
          </span>
        </div>
      </div>
    </QueryState>
  )
}

export function SettingsPage() {
  const budget = useCli(["budget"], api.budget)
  const bridge = useCli(["bridge"], api.bridgeInfo)
  const { theme, setTheme } = useTheme()

  return (
    <Page title="设置" description="默认路由策略、全局预算和外观。修改直接写入 Every Free API 的配置文件。">
      <Card>
        <CardHeader>
          <CardTitle>默认路由策略</CardTitle>
          <CardDescription>Agent 调用标准能力时，按这个策略在多个供应商之间选择。</CardDescription>
        </CardHeader>
        <CardContent>
          <StrategyForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>预算</CardTitle>
        </CardHeader>
        <CardContent>
          <BudgetForm budget={budget.data} onSaved={budget.reload} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>外观</CardTitle>
        </CardHeader>
        <CardContent>
          <ToggleGroup
            type="single"
            variant="outline"
            value={theme}
            onValueChange={(v) => v && setTheme(v as typeof theme)}
          >
            <ToggleGroupItem value="light">浅色</ToggleGroupItem>
            <ToggleGroupItem value="dark">深色</ToggleGroupItem>
            <ToggleGroupItem value="system">跟随系统</ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
      </Card>
      {bridge.data ? (
        <Card>
          <CardHeader>
            <CardTitle>核心连接</CardTitle>
            <CardDescription>
              {bridge.data.mode === "standalone"
                ? "桌面应用调用随应用附带的 CLI（内置 Node，无需另装），读取和修改配置（every-free-api … --json）。"
                : "开发模式：桌面应用通过仓库里的 CLI 读取和修改配置（node dist/cli/index.js … --json）。"}
            </CardDescription>
            <CardAction>
              <Button
                variant="outline"
                size="sm"
                onClick={() => api.openDataDir().catch((e) => toast.error("打不开数据目录", { description: errorText(e) }))}
              >
                在访达中打开数据目录
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-1 font-mono text-xs text-muted-foreground">
            {bridge.data.node ? <div>node: {bridge.data.node}</div> : null}
            <div>
              cli: {bridge.data.cli} {bridge.data.cli_exists ? "" : "（不存在，请先在仓库根目录 npm run build）"}
            </div>
            {bridge.data.stable_binary ? <div>客户端启动的副本: {bridge.data.stable_binary}</div> : null}
            <div>EVERY_FREE_API_HOME: {bridge.data.data_dir ?? "~/.every-free-api（默认）"}</div>
            <div>CLAUDE_CONFIG_DIR: {bridge.data.claude_config_dir ?? "~（默认）"}</div>
            <div>CODEX_HOME: {bridge.data.codex_home ?? "~/.codex（默认）"}</div>
            <div>PI_CODING_AGENT_DIR: {bridge.data.pi_dir ?? "~/.pi/agent（默认）"}</div>
          </CardContent>
        </Card>
      ) : null}
    </Page>
  )
}
