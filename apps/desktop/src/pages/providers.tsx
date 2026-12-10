import { useState } from "react"
import { CheckCircle2Icon, KeyRoundIcon, PlugZapIcon, WalletIcon } from "lucide-react"
import { toast } from "sonner"

import { Page, QueryState, ReloadButton } from "@/components/page"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { NumberTicker } from "@/components/ui/number-ticker"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, usd, type BalanceResult, type ProviderStatus } from "@/lib/api"

const BILLING_LABEL: Record<string, string> = { free: "免费", paid: "付费", unknown: "未知", default: "按工具" }

function keyBadge(p: ProviderStatus) {
  if (!p.needsKey && p.keyRef === "none") return <Badge variant="secondary">无需 Key</Badge>
  if (p.hasKey) return <Badge variant="outline">已配置 Key</Badge>
  return <Badge variant="destructive">需要 Key</Badge>
}

export function ProvidersPage() {
  const q = useCli(["providers"], api.providers)
  const [busy, setBusy] = useState<string | null>(null)
  const [balances, setBalances] = useState<Record<string, BalanceResult>>({})

  async function test(id: string) {
    setBusy(`test:${id}`)
    try {
      const r = await api.testProvider(id)
      if (r.ok) toast.success(`${id} 连接正常`, { description: r.message })
      else toast.error(`${id} 连接失败`, { description: r.message })
    } catch (e) {
      toast.error(`${id} 连接失败`, { description: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  async function balance(id: string) {
    setBusy(`balance:${id}`)
    try {
      const r = await api.balance(id)
      setBalances((b) => ({ ...b, [id]: r }))
    } catch (e) {
      toast.error(`${id} 余额读取失败`, { description: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  const rows = q.data ?? []
  const stats = [
    { label: "供应商", value: rows.length, icon: PlugZapIcon },
    { label: "已启用", value: rows.filter((p) => p.enabled).length, icon: CheckCircle2Icon },
    { label: "缺少 Key", value: rows.filter((p) => p.needsKey && !p.hasKey).length, icon: KeyRoundIcon },
    { label: "可查余额", value: rows.filter((p) => p.canBalance).length, icon: WalletIcon },
  ]

  return (
    <Page
      title="供应商"
      description="已配置的工具供应商、Key 状态、余额和连接测试。连接测试和余额读取都不产生费用。"
      actions={<ReloadButton onClick={q.reload} loading={q.loading} />}
    >
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label} size="sm">
            <CardHeader>
              <CardDescription className="flex items-center gap-2">
                <s.icon className="size-4" />
                {s.label}
              </CardDescription>
              <CardTitle className="text-3xl tabular-nums">
                <NumberTicker value={s.value} />
              </CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>
      <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>供应商</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>计费</TableHead>
                <TableHead>Key</TableHead>
                <TableHead>余额</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                    还没有供应商。在终端运行 every-free-api init 或 every-free-api provider add。
                  </TableCell>
                </TableRow>
              ) : null}
              {rows.map((p) => {
                const b = balances[p.id]
                return (
                  <TableRow key={p.id}>
                    <TableCell>
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.id} · {p.kind}
                        {p.importedFrom ? ` · 导入自 ${p.importedFrom}` : ""}
                      </div>
                    </TableCell>
                    <TableCell>
                      {p.error ? (
                        <Badge variant="destructive">异常</Badge>
                      ) : p.enabled ? (
                        <Badge>已启用</Badge>
                      ) : (
                        <Badge variant="outline">已停用</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="outline">{BILLING_LABEL[p.billing] ?? p.billing}</Badge>
                        {p.paidAllowed ? (
                          <Badge variant="secondary">付费已授权 ≤ {usd(p.maxCostPerCallUsd)}</Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>{keyBadge(p)}</TableCell>
                    <TableCell className="tabular-nums">
                      {!p.canBalance ? (
                        <span className="text-muted-foreground">不支持</span>
                      ) : b ? (
                        b.usd == null ? "未知" : `$${b.usd.toFixed(2)}`
                      ) : (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => balance(p.id)}
                          disabled={busy !== null || (p.needsKey && !p.hasKey)}
                        >
                          {busy === `balance:${p.id}` ? <Spinner /> : <WalletIcon />}
                          查询
                        </Button>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => test(p.id)}
                        disabled={!p.canTest || busy !== null}
                        aria-label={`测试 ${p.id}`}
                      >
                        {busy === `test:${p.id}` ? <Spinner /> : <PlugZapIcon />}
                        测试连接
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>
      </QueryState>
    </Page>
  )
}
