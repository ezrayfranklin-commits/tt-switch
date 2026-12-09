import { useState } from "react"
import { DownloadIcon, TerminalSquareIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import { Page, QueryState, ReloadButton } from "@/components/page"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Kbd } from "@/components/ui/kbd"
import { Spinner } from "@/components/ui/spinner"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, type ClientStatus } from "@/lib/api"

const DESCRIPTION: Record<string, string> = {
  claude: "写入 ~/.claude.json 的用户级 mcpServers，修改前自动备份，其他配置保持不变。",
  codex: "写入 ~/.codex/config.toml 的 [mcp_servers]。在 main 分支开发中，合并后这里会自动可用。",
  pi: "写入 Pi 的 mcp.json。在 main 分支开发中，合并后这里会自动可用。",
}

function ClientCard({ client, onChanged }: { client: ClientStatus; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const installed = client.installed === true

  async function apply() {
    setBusy(true)
    try {
      const r = installed ? await api.uninstall(client.id) : await api.install(client.id)
      if (!r.changed) toast.info(installed ? "原本就没有安装" : "已经安装过了", { description: r.file })
      else
        toast.success(installed ? `已从 ${client.label} 卸载` : `已安装到 ${client.label}`, {
          description: `${r.file}${r.backup ? `（备份：${r.backup}）` : ""}。重启 ${client.label} 后生效。`,
        })
      onChanged()
    } catch (e) {
      toast.error("操作失败", { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className={client.supported ? undefined : "opacity-70"}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TerminalSquareIcon className="size-4" />
          {client.label}
        </CardTitle>
        <CardDescription>{DESCRIPTION[client.id] ?? client.note}</CardDescription>
        <CardAction>
          {!client.supported ? (
            <Badge variant="outline">即将支持</Badge>
          ) : installed ? (
            <Badge>已安装</Badge>
          ) : (
            <Badge variant="secondary">未安装</Badge>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-2 text-xs text-muted-foreground">
        {client.file ? (
          <div>
            配置文件 <span className="font-mono">{client.file}</span>
          </div>
        ) : null}
        {client.entry ? (
          <div className="truncate font-mono" title={[client.entry.command, ...client.entry.args].join(" ")}>
            {client.entry.command} {client.entry.args.join(" ")}
          </div>
        ) : null}
        <div>
          检查命令 <Kbd>{client.checkCommand}</Kbd>
        </div>
      </CardContent>
      <CardFooter>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant={installed ? "outline" : "default"}
              disabled={!client.supported || busy}
              aria-label={`${installed ? "卸载" : "安装到"} ${client.label}`}
            >
              {busy ? <Spinner /> : installed ? <Trash2Icon /> : <DownloadIcon />}
              {installed ? "卸载" : "一键安装"}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {installed ? `从 ${client.label} 卸载 Agent Switch？` : `安装 Agent Switch 到 ${client.label}？`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {installed
                  ? `会从 ${client.file ?? "配置文件"} 删除 agent-switch 这一项，修改前先备份。`
                  : `会在 ${client.file ?? "配置文件"} 添加 agent-switch MCP 服务，修改前先备份，其他配置不动。`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={apply}>{installed ? "卸载" : "安装"}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardFooter>
    </Card>
  )
}

export function ClientsPage() {
  const q = useCli(["clients"], api.clients)
  return (
    <Page
      title="客户端"
      description="把 Agent Switch 作为 MCP 服务装进 Agent 客户端。装好后 Agent 通过 search_tools / call_tool 使用所有供应商。"
      actions={<ReloadButton onClick={q.reload} loading={q.loading} />}
    >
      <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
        <div className="grid gap-4 lg:grid-cols-3">
          {(q.data ?? []).map((c) => (
            <ClientCard key={c.id} client={c} onChanged={q.reload} />
          ))}
        </div>
      </QueryState>
    </Page>
  )
}
