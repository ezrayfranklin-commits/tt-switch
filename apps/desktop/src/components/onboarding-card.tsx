import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { CheckIcon, DownloadIcon, PlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { ImportMcpDialog, newServers, useImportPreview } from "@/components/import-mcp-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, usd, type ProviderStatus } from "@/lib/api"
import { STRATEGY_INFO } from "@/lib/labels"

export const GUIDE_DISMISSED_KEY = "every-free-api.guide.dismissed"

/** A provider counts once it is enabled and has the key it needs. The offline Mock does not count. */
export const usableProvider = (p: ProviderStatus) => p.enabled && p.kind !== "mock" && (!p.needsKey || p.hasKey === true)

/** First-run guide on top of the providers page (design 0001 §4.1). Hides itself when steps 1 and 2 are done. */
export function OnboardingCard({ providers, onAdd }: { providers: ProviderStatus[]; onAdd: () => void }) {
  const qc = useQueryClient()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(GUIDE_DISMISSED_KEY) === "1")
  const clients = useCli(["clients"], api.clients, { enabled: !dismissed })
  const strategy = useCli(["strategy"], api.strategy, { enabled: !dismissed })
  const claude = clients.data?.find((c) => c.id === "claude")
  const preview = useImportPreview("claude", !dismissed && Boolean(claude?.configDirExists))
  const [installing, setInstalling] = useState(false)

  const usable = providers.filter(usableProvider)
  const installedIn = (clients.data ?? []).filter((c) => c.installed)
  const step1 = usable.length > 0
  const step2 = installedIn.length > 0
  const paid = providers.filter((p) => p.enabled && p.paidAllowed)
  const importable = newServers(preview.data, providers).length
  const done = [step1, step2, true].filter(Boolean).length

  if (dismissed || (step1 && step2)) return null

  function dismiss() {
    localStorage.setItem(GUIDE_DISMISSED_KEY, "1")
    setDismissed(true)
  }

  async function installClaude() {
    setInstalling(true)
    try {
      const r = await api.install("claude")
      toast.success("已装入 Claude Code", { description: `重启 Claude Code 后生效。修改前已备份 ${r.file}。` })
      await qc.invalidateQueries({ queryKey: ["clients"] })
    } catch (e) {
      toast.error("安装失败", { description: errorText(e) })
    } finally {
      setInstalling(false)
    }
  }

  const detected = (clients.data ?? []).filter((c) => c.supported && c.configDirExists)

  return (
    <Card aria-label="快速开始">
      <CardHeader>
        <CardTitle>快速开始 · 3 步让 Agent 用上工具</CardTitle>
        <CardDescription>进度 {done}/3</CardDescription>
        <CardAction>
          <Button variant="ghost" size="sm" onClick={dismiss}>
            <XIcon />
            暂不提示
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        <Progress value={(done / 3) * 100} aria-label="快速开始进度" />
        <ItemGroup className="gap-2">
          <Item variant="outline" size="sm">
            <ItemMedia>
              <StepMark n={1} done={step1} />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>添加工具供应商</ItemTitle>
              <ItemDescription>
                {step1
                  ? `已添加 ${usable.map((p) => p.name).join("、")}`
                  : "选 Treg、Monid、o11 或 ToolRouter，填上 API Key；也可以导入 AI 客户端里已有的 MCP。"}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <ImportMcpDialog clients={clients.data ?? undefined}>
                <Button size="sm" variant={importable > 0 ? "secondary" : "outline"}>
                  <DownloadIcon />
                  导入已有 MCP{importable > 0 ? `（${importable}）` : ""}
                </Button>
              </ImportMcpDialog>
              <Button size="sm" variant={step1 ? "outline" : "default"} onClick={onAdd}>
                <PlusIcon />
                {step1 ? "继续添加" : "添加供应商"}
              </Button>
            </ItemActions>
          </Item>
          <Item variant="outline" size="sm">
            <ItemMedia>
              <StepMark n={2} done={step2} />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>装到 AI 客户端</ItemTitle>
              <ItemDescription>
                {step2
                  ? `已装入 ${installedIn.map((c) => c.label).join("、")}`
                  : detected.length
                    ? `检测到 ${detected.map((c) => c.label).join("、")}，还没有安装。`
                    : "没有检测到 Claude Code、Codex 或 Pi。"}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button size="sm" variant="outline" asChild>
                <a href="#clients">去客户端页</a>
              </Button>
              {claude?.configDirExists && !claude.installed ? (
                <Button size="sm" variant={step1 ? "default" : "outline"} onClick={installClaude} disabled={installing}>
                  {installing ? <Spinner /> : null}
                  安装到 Claude Code
                </Button>
              ) : null}
            </ItemActions>
          </Item>
          <Item variant="outline" size="sm">
            <ItemMedia>
              <StepMark n={3} done />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>
                花费保护
                <Badge variant="secondary">已默认开启</Badge>
              </ItemTitle>
              <ItemDescription>
                {strategy.data ? `路由策略「${STRATEGY_INFO[strategy.data.strategy].label}」。` : ""}
                {paid.length === 0
                  ? "没有授权任何付费调用，当前不会产生费用。"
                  : `已授权付费：${paid.map((p) => `${p.name} 每次不超过 ${usd(p.maxCostPerCallUsd)}`).join("、")}。`}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button size="sm" variant="outline" asChild>
                <a href="#settings">调整策略与预算</a>
              </Button>
            </ItemActions>
          </Item>
        </ItemGroup>
      </CardContent>
    </Card>
  )
}

function StepMark({ n, done }: { n: number; done: boolean }) {
  return (
    <Badge variant={done ? "default" : "outline"} className="size-6 rounded-full p-0" aria-label={done ? `第 ${n} 步已完成` : `第 ${n} 步`}>
      {done ? <CheckIcon /> : n}
    </Badge>
  )
}
