import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  CheckCircle2Icon,
  DownloadIcon,
  ExternalLinkIcon,
  FlaskConicalIcon,
  KeyRoundIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlugZapIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  WalletIcon,
} from "lucide-react"
import { toast } from "sonner"

import { ImportMcpDialog } from "@/components/import-mcp-dialog"
import { OnboardingCard } from "@/components/onboarding-card"
import { Page, QueryState, ReloadButton } from "@/components/page"
import { ProviderDialog, type ProviderDialogTarget } from "@/components/provider-dialog"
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
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { NumberTicker } from "@/components/ui/number-ticker"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, usd, type ProviderStatus, type TestResult } from "@/lib/api"
import { effectiveBilling, PRESET_INFO, TEST_STATUS_INFO } from "@/lib/labels"

type Filter = "all" | "enabled" | "missingKey" | "paid"
type Balance = { usd: number | null; at: Date; note?: string | null }

const missingKey = (p: ProviderStatus) => p.needsKey && !p.hasKey
const canQueryBalance = (p: ProviderStatus) => p.canBalance && !missingKey(p)
const QUICK_PRESETS = ["treg", "monid", "o11", "toolrouter"]

function without<T>(m: Record<string, T>, key: string): Record<string, T> {
  const n = { ...m }
  delete n[key]
  return n
}

function when(d: Date): string {
  const s = Math.round((Date.now() - d.getTime()) / 1000)
  if (s < 60) return "刚刚"
  if (s < 3600) return `${Math.round(s / 60)} 分钟前`
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
}

export function ProvidersPage() {
  const qc = useQueryClient()
  const q = useCli(["providers"], api.providers)
  const [filter, setFilter] = useState<Filter>("all")
  const [dialog, setDialog] = useState<ProviderDialogTarget | null>(null)
  const [removing, setRemoving] = useState<ProviderStatus | null>(null)
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [tests, setTests] = useState<Record<string, TestResult>>({})
  const [balances, setBalances] = useState<Record<string, Balance>>({})

  const rows = q.data ?? []
  const refresh = () => qc.invalidateQueries({ queryKey: ["providers"] })

  async function withBusy<T>(tag: string, run: () => Promise<T>): Promise<T | undefined> {
    setBusy((b) => new Set(b).add(tag))
    try {
      return await run()
    } finally {
      setBusy((b) => {
        const n = new Set(b)
        n.delete(tag)
        return n
      })
    }
  }

  async function test(p: ProviderStatus) {
    await withBusy(`test:${p.id}`, async () => {
      let r: TestResult
      try {
        r = await api.testProvider(p.id)
      } catch (e) {
        toast.error(`${p.name} 测试失败`, { description: errorText(e) })
        return
      }
      setTests((t) => ({ ...t, [p.id]: r }))
      if (r.balanceUsd !== undefined) setBalances((b) => ({ ...b, [p.id]: { usd: r.balanceUsd ?? null, at: new Date() } }))
      if (!r.supported) toast.info(`${p.name} 不支持连接测试`)
      else if (r.status === "ok") toast.success(`${p.name} 连接正常`, { description: r.keyChecked ? `Key 有效。${r.message}` : r.message })
      else if (r.status === "warning_no_key")
        toast.warning(`${p.name} 可以连上，但还没填 API Key，暂时不能调用工具`, {
          action: { label: "立即填 Key", onClick: () => setDialog({ mode: "edit", provider: p, focus: "key" }) },
        })
      else if (r.status === "auth_failed")
        toast.error(`${p.name} 的 API Key 无效或已过期`, {
          description: "请检查是否复制完整、有没有多余空格。",
          action: { label: "重新填写", onClick: () => setDialog({ mode: "edit", provider: p, focus: "key" }) },
        })
      else toast.error(`连不上 ${p.name}`, { description: r.message })
    })
  }

  async function balance(p: ProviderStatus, quiet = false) {
    await withBusy(`balance:${p.id}`, async () => {
      try {
        const r = await api.balance(p.id)
        setBalances((b) => ({ ...b, [p.id]: { usd: r.usd ?? null, at: new Date(), note: r.note } }))
      } catch (e) {
        if (!quiet) toast.error(`${p.name} 余额读取失败`, { description: errorText(e) })
      }
    })
  }

  async function setEnabled(p: ProviderStatus, on: boolean) {
    await withBusy(`enable:${p.id}`, async () => {
      try {
        await api.setEnabled(p.id, on)
        toast.success(on ? `已启用 ${p.name}` : `已停用 ${p.name}`, { description: on ? undefined : "Agent 不会再看到它的工具。" })
        await refresh()
      } catch (e) {
        toast.error("操作失败", { description: errorText(e) })
      }
    })
  }

  async function remove(p: ProviderStatus) {
    try {
      const r = await api.removeProvider(p.id)
      toast.success(`已删除 ${p.name}`, { description: r.secretsDeleted ? "保存在本机的 Key 也已删除。" : undefined })
      setTests((t) => without(t, p.id))
      setBalances((b) => without(b, p.id))
      await refresh()
    } catch (e) {
      toast.error("删除失败", { description: errorText(e) })
    }
  }

  async function addMock() {
    await withBusy("mock", async () => {
      try {
        await api.addProvider({ preset: "mock", keyMode: "none", allowPaid: false })
        toast.success("已添加 Mock 体验数据", { description: "离线假数据，不联网、不花钱。" })
        await refresh()
      } catch (e) {
        toast.error("添加失败", { description: errorText(e) })
      }
    })
  }

  const filters: Array<{ id: Filter; label: string; value: number; icon: typeof PlugZapIcon; warn?: boolean }> = [
    { id: "all", label: "全部供应商", value: rows.length, icon: PlugZapIcon },
    { id: "enabled", label: "已启用", value: rows.filter((p) => p.enabled).length, icon: CheckCircle2Icon },
    { id: "missingKey", label: "缺少 Key", value: rows.filter(missingKey).length, icon: KeyRoundIcon, warn: true },
    { id: "paid", label: "已授权付费", value: rows.filter((p) => p.paidAllowed).length, icon: WalletIcon },
  ]
  const shown = rows.filter((p) =>
    filter === "enabled" ? p.enabled : filter === "missingKey" ? missingKey(p) : filter === "paid" ? p.paidAllowed : true
  )
  const balanceable = rows.filter(canQueryBalance)

  const importButton = (
    <ImportMcpDialog>
      <Button variant="outline" size="sm">
        <DownloadIcon />
        导入 MCP
      </Button>
    </ImportMcpDialog>
  )

  return (
    <Page
      title="供应商"
      description="管理工具平台和 MCP 服务器的 API Key、余额和付费上限。连接测试和余额查询都不花钱。"
      actions={
        <>
          {importButton}
          {balanceable.length ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy.size > 0}
              onClick={() => Promise.all(balanceable.map((p) => balance(p, true)))}
            >
              <WalletIcon />
              刷新全部余额
            </Button>
          ) : null}
          <ReloadButton onClick={q.reload} loading={q.loading} />
          <Button size="sm" onClick={() => setDialog({ mode: "add" })}>
            <PlusIcon />
            添加供应商
          </Button>
        </>
      }
    >
      {q.data ? <OnboardingCard providers={rows} onAdd={() => setDialog({ mode: "add" })} /> : null}

      {rows.length ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {filters.map((s) => (
            <button
              key={s.id}
              type="button"
              className="text-left"
              aria-pressed={filter === s.id}
              onClick={() => setFilter(filter === s.id ? "all" : s.id)}
            >
              <Card size="sm" className={filter === s.id ? "ring-2 ring-primary" : undefined}>
                <CardHeader>
                  <CardDescription className={`flex items-center gap-2 ${s.warn && s.value > 0 ? "text-destructive" : ""}`}>
                    <s.icon className="size-4" />
                    {s.label}
                  </CardDescription>
                  <CardTitle className="text-3xl tabular-nums">
                    <NumberTicker value={s.value} />
                  </CardTitle>
                </CardHeader>
              </Card>
            </button>
          ))}
        </div>
      ) : null}

      <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
        {rows.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PlugZapIcon />
              </EmptyMedia>
              <EmptyTitle>还没有添加任何工具供应商</EmptyTitle>
              <EmptyDescription>选一个平台填上 API Key，或者把 Claude Code、Codex、Pi 里已有的 MCP 服务器导入进来。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="text-sm font-medium">快速开始</div>
              <div className="flex flex-wrap justify-center gap-2">
                {QUICK_PRESETS.map((k) => (
                  <Button key={k} variant="outline" onClick={() => setDialog({ mode: "add", preset: k })}>
                    <PlusIcon />
                    {PRESET_INFO[k].label}
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => setDialog({ mode: "add" })}>
                  <PlusIcon />
                  添加供应商
                </Button>
                <ImportMcpDialog>
                  <Button variant="outline">
                    <DownloadIcon />
                    从 Claude Code / Codex / Pi 导入 MCP
                  </Button>
                </ImportMcpDialog>
              </div>
              <Button variant="ghost" size="sm" onClick={addMock} disabled={busy.has("mock")}>
                {busy.has("mock") ? <Spinner /> : <FlaskConicalIcon />}
                添加 Mock 体验数据（离线、免费）
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-14">启用</TableHead>
                  <TableHead>供应商</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead>付费额度</TableHead>
                  <TableHead>余额</TableHead>
                  <TableHead>连接</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                      没有符合条件的供应商。
                      <Button variant="link" size="sm" onClick={() => setFilter("all")}>
                        显示全部
                      </Button>
                    </TableCell>
                  </TableRow>
                ) : null}
                {shown.map((p) => (
                  <ProviderRow
                    key={p.id}
                    p={p}
                    busy={busy}
                    test={tests[p.id]}
                    balance={balances[p.id]}
                    onEnable={(on) => setEnabled(p, on)}
                    onEdit={(focus) => setDialog({ mode: "edit", provider: p, focus })}
                    onTest={() => test(p)}
                    onBalance={() => balance(p)}
                    onRemove={() => setRemoving(p)}
                  />
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </QueryState>

      <ProviderDialog
        target={dialog}
        existingIds={rows.map((p) => p.id)}
        onClose={() => setDialog(null)}
        onSaved={(p, added) => {
          void refresh()
          if (added && p.canTest) void test(p)
        }}
      />

      <AlertDialog open={removing != null} onOpenChange={(o) => (o ? null : setRemoving(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除供应商 {removing?.name}？</AlertDialogTitle>
            <AlertDialogDescription>
              Agent 将不再能用它的工具。保存在本机的 Key、环境变量和请求头也会一起删除，环境变量里的 Key 不受影响。这一步不能撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && remove(removing)}>
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}

function ProviderRow({
  p,
  busy,
  test,
  balance,
  onEnable,
  onEdit,
  onTest,
  onBalance,
  onRemove,
}: {
  p: ProviderStatus
  busy: Set<string>
  test?: TestResult
  balance?: Balance
  onEnable: (on: boolean) => void
  onEdit: (focus?: "key" | "paid") => void
  onTest: () => void
  onBalance: () => void
  onRemove: () => void
}) {
  const testing = busy.has(`test:${p.id}`)
  const kindLabel = PRESET_INFO[p.kind]?.label ?? p.kind
  const billing = effectiveBilling(p)
  return (
    <TableRow>
      <TableCell>
        <Switch
          checked={p.enabled}
          onCheckedChange={onEnable}
          disabled={busy.has(`enable:${p.id}`)}
          aria-label={`${p.enabled ? "停用" : "启用"} ${p.name}`}
        />
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-2 font-medium">
          {p.name}
          {p.error ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="destructive">配置有误</Badge>
              </TooltipTrigger>
              <TooltipContent>{p.error}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <div className="text-xs text-muted-foreground">
          {p.id} · {kindLabel}
          {p.importedFrom ? ` · 导入自 ${p.importedFrom.split(":")[0]}` : ""}
        </div>
      </TableCell>
      <TableCell>
        <KeyCell p={p} onEdit={() => onEdit("key")} />
      </TableCell>
      <TableCell>
        <Button variant="ghost" size="xs" className="-ml-2" onClick={() => onEdit("paid")} aria-label={`设置 ${p.name} 的付费额度`}>
          {billing === "unknown" ? (
            <Badge variant="destructive">计费未知·点此设置</Badge>
          ) : p.paidAllowed ? (
            <span>允许付费 ≤ {usd(p.maxCostPerCallUsd)}/次</span>
          ) : (
            <span className="text-muted-foreground">{billing === "free" ? "免费" : "仅免费"}</span>
          )}
        </Button>
      </TableCell>
      <TableCell className="tabular-nums">
        {!p.canBalance ? (
          <span className="text-muted-foreground">不支持</span>
        ) : missingKey(p) ? (
          <span className="text-muted-foreground">填 Key 后可查</span>
        ) : balance ? (
          <Button variant="ghost" size="xs" className="-ml-2 h-auto flex-col items-start gap-0 py-0.5" onClick={onBalance} aria-label={`刷新 ${p.name} 余额`}>
            <span>{balance.usd == null ? "未知" : `$${balance.usd.toFixed(2)}`}</span>
            <span className="text-xs font-normal text-muted-foreground">{when(balance.at)}</span>
          </Button>
        ) : (
          <Button size="xs" variant="ghost" className="-ml-2" onClick={onBalance} disabled={busy.has(`balance:${p.id}`)}>
            {busy.has(`balance:${p.id}`) ? <Spinner /> : <RefreshCwIcon />}
            查询
          </Button>
        )}
      </TableCell>
      <TableCell>
        {test && test.supported ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge variant={TEST_STATUS_INFO[test.status]?.variant ?? "outline"}>{TEST_STATUS_INFO[test.status]?.label ?? test.status}</Badge>
            </TooltipTrigger>
            <TooltipContent>{test.message}</TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-xs text-muted-foreground">{p.canTest ? "未测试" : "不支持"}</span>
        )}
      </TableCell>
      <TableCell className="text-right">
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="outline" onClick={onTest} disabled={!p.canTest || testing} aria-label={`测试 ${p.id}`}>
            {testing ? <Spinner /> : <PlugZapIcon />}
            测试连接
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`${p.name} 更多操作`}>
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onEdit()}>
                <PencilIcon />
                编辑 / 配置 Key
              </DropdownMenuItem>
              {p.signupUrl ? (
                <DropdownMenuItem asChild>
                  <a href={p.signupUrl} target="_blank" rel="noreferrer">
                    <ExternalLinkIcon />
                    打开官网控制台
                  </a>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                <Trash2Icon />
                删除供应商
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </TableCell>
    </TableRow>
  )
}

function KeyCell({ p, onEdit }: { p: ProviderStatus; onEdit: () => void }) {
  if (missingKey(p))
    return (
      <div className="space-y-0.5">
        <Button size="xs" variant="destructive" onClick={onEdit} aria-label={`给 ${p.name} 填 Key`}>
          <KeyRoundIcon />
          去填 Key
        </Button>
        {p.keySource === "env" && p.keyEnvName ? (
          <div className="text-xs text-muted-foreground">或设置环境变量 {p.keyEnvName}</div>
        ) : null}
      </div>
    )
  if (!p.needsKey && (p.keySource ?? "none") === "none") return <span className="text-muted-foreground">无需 Key</span>
  if (p.keySource === "env")
    return (
      <span>
        环境变量 <span className="font-mono text-xs">{p.keyEnvName}</span>（{p.hasKey ? "已生效" : "未设置"}）
      </span>
    )
  return (
    <Button variant="ghost" size="xs" className="-ml-2" onClick={onEdit} aria-label={`修改 ${p.name} 的 Key`}>
      已配置 <span className="font-mono">{p.keyHint ?? "••••"}</span>
    </Button>
  )
}
