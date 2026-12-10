import { useState } from "react"
import { CopyIcon, DownloadIcon, HistoryIcon, ImportIcon, TerminalSquareIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import { ImportMcpDialog, newServers, useImportPreview } from "@/components/import-mcp-dialog"
import { Page, QueryState, ReloadButton } from "@/components/page"
import { Alert, AlertDescription } from "@/components/ui/alert"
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field"
import { Kbd } from "@/components/ui/kbd"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, type ClientStatus } from "@/lib/api"
import { copyText, shortPath } from "@/lib/paths"
import { usableProvider } from "@/lib/provider-checks"

const DESCRIPTION: Record<string, string> = {
  claude: "写入 Claude Code 用户级配置（~/.claude.json）的 mcpServers。",
  codex: "写入 Codex 的 config.toml（[mcp_servers]），保留注释和其他服务器。",
  pi: "写入 Pi 的 mcp.json，保留其他服务器和缩进。",
}

export const baseName = (p: string) => p.split("/").pop() ?? p

/**
 * Pick a backup (newest first) and put it back with `restore <client> --from <file>`.
 * With `open` / `onOpenChange` it has no trigger button of its own (opened from the client popover).
 */
export function RestoreDialog({
  client,
  onChanged,
  open: openProp,
  onOpenChange,
}: {
  client: ClientStatus
  onChanged: () => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [openState, setOpenState] = useState(false)
  const open = openProp ?? openState
  const setOpen = onOpenChange ?? setOpenState
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const q = useCli(["backups", client.id], () => api.backups(client.id), { enabled: open })
  const list = q.data?.backups ?? []
  const from = picked ?? list[0] ?? null

  async function restore() {
    if (!from) return
    setBusy(true)
    try {
      const r = await api.restore(client.id, from)
      toast.success(`已恢复 ${client.label} 配置`, {
        description: `${shortPath(r.file)} ← ${baseName(r.from)}${r.previous ? `。恢复前的文件另存为 ${baseName(r.previous)}` : ""}。重启 ${client.label} 后生效。`,
      })
      setOpen(false)
      setPicked(null)
      onChanged()
    } catch (e) {
      toast.error("恢复失败", { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {openProp === undefined ? (
        <DialogTrigger asChild>
          <Button variant="ghost" disabled={client.backups === 0} aria-label={`恢复 ${client.label} 配置`}>
            <HistoryIcon />
            恢复备份
          </Button>
        </DialogTrigger>
      ) : null}
      <DialogContent className="sm:max-w-lg [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>恢复 {client.label} 配置</DialogTitle>
          <DialogDescription>
            用所选备份覆盖 <span className="font-mono break-all">{shortPath(client.file)}</span>。当前文件会先另存一份，恢复也能撤销。
          </DialogDescription>
        </DialogHeader>
        <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
          <ScrollArea className="max-h-64">
            <RadioGroup value={from ?? undefined} onValueChange={setPicked} className="gap-2">
              {list.map((b, i) => (
                <FieldLabel key={b} htmlFor={`backup-${i}`}>
                  <Field orientation="horizontal">
                    <FieldTitle className="min-w-0 font-mono text-xs break-all">
                      {baseName(b)}
                      {i === 0 ? <Badge variant="secondary">最新</Badge> : null}
                    </FieldTitle>
                    <RadioGroupItem value={b} id={`backup-${i}`} aria-label={baseName(b)} />
                  </Field>
                </FieldLabel>
              ))}
            </RadioGroup>
          </ScrollArea>
        </QueryState>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">取消</Button>
          </DialogClose>
          <Button onClick={restore} disabled={!from || busy}>
            {busy ? <Spinner /> : null}
            恢复
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A path shortened to ~/…, full path in a tooltip, plus a copy button. */
function PathLine({ label, value, mono = true, what }: { label: string; value: string; mono?: boolean; what: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0">{label}</span>
      {mono ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="min-w-0 truncate font-mono">{shortPath(value)}</span>
          </TooltipTrigger>
          <TooltipContent>{value}</TooltipContent>
        </Tooltip>
      ) : (
        <Kbd>{value}</Kbd>
      )}
      <Button variant="ghost" size="icon-xs" onClick={() => copyText(value, what)} aria-label={`复制${what}`}>
        <CopyIcon />
      </Button>
    </div>
  )
}

function ClientCard({ client, onChanged, hasUsableProvider }: { client: ClientStatus; onChanged: () => void; hasUsableProvider: boolean }) {
  const [busy, setBusy] = useState(false)
  const [justInstalled, setJustInstalled] = useState(false)
  const preview = useImportPreview(client.id, client.supported && client.configDirExists)
  const providers = useCli(["providers"], api.providers)
  const importable = newServers(preview.data, providers.data).length
  const installed = client.installed === true
  const legacy = client.legacy ?? []
  const canWrite = client.supported && client.installed !== null && (installed || client.configDirExists)

  async function apply() {
    setBusy(true)
    try {
      const r = installed ? await api.uninstall(client.id) : await api.install(client.id)
      setJustInstalled(!installed && r.changed)
      if (!r.changed) toast.info(installed ? "原本就没有安装" : "已经安装过了", { description: r.file })
      else
        toast.success(installed ? `已从 ${client.label} 卸载` : `已安装到 ${client.label}`, {
          description: `${shortPath(r.file)}${r.removedLegacy?.length ? `，已删除旧名称条目 ${r.removedLegacy.join("、")}` : ""}${r.backup ? `（备份：${baseName(r.backup)}）` : ""}。重启 ${client.label} 后生效。`,
        })
      onChanged()
    } catch (e) {
      toast.error("操作失败", { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TerminalSquareIcon className="size-4" />
          {client.label}
        </CardTitle>
        <CardDescription>{`${DESCRIPTION[client.id] ?? ""}修改前自动备份。`}</CardDescription>
        <CardAction>
          {client.installed === null ? (
            <Badge variant="destructive">读取失败</Badge>
          ) : installed ? (
            <Badge>已安装</Badge>
          ) : (
            <Badge variant="secondary">未安装</Badge>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-2 text-xs text-muted-foreground">
        <PathLine label="配置文件" value={client.file} what="配置文件路径" />
        {client.entry ? (
          <div className="truncate font-mono" title={[client.entry.command, ...client.entry.args].join(" ")}>
            {client.entry.command} {client.entry.args.join(" ")}
          </div>
        ) : null}
        <PathLine label="检查命令" value={client.checkCommand} mono={false} what="检查命令" />
        <div>
          历史备份 {client.backups} 份
          {importable ? ` · 发现 ${importable} 个未导入的 MCP` : ""}
        </div>
        {(installed || justInstalled) && !hasUsableProvider ? (
          <Alert>
            <AlertDescription>
              已装入 {client.label}。别忘了去<a href="#providers" className="underline underline-offset-4">「供应商」页</a>添加工具平台并填写 Key。
            </AlertDescription>
          </Alert>
        ) : null}
        {legacy.length && !client.error ? (
          <Alert>
            <AlertDescription>
              {`发现改名前的旧条目 ${legacy.join("、")}（Agent Switch）。${installed ? "卸载会一并删除它" : "一键安装会替换它"}，修改前先备份。`}
            </AlertDescription>
          </Alert>
        ) : null}
        {client.error ? (
          <Alert variant="destructive">
            <AlertDescription>{client.error}</AlertDescription>
          </Alert>
        ) : !client.configDirExists && !installed ? (
          <Alert>
            <AlertDescription>没找到配置目录，请先安装 {client.label}。</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant={installed ? "outline" : "default"} disabled={!canWrite || busy} aria-label={`${installed ? "卸载" : "安装到"} ${client.label}`}>
              {busy ? <Spinner /> : installed ? <Trash2Icon /> : <DownloadIcon />}
              {installed ? "卸载" : "一键安装"}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {installed ? `从 ${client.label} 卸载 Every Free API？` : `安装 Every Free API 到 ${client.label}？`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {installed
                  ? `会从 ${shortPath(client.file)} 删除 every-free-api${legacy.length ? ` 和旧条目 ${legacy.join("、")}` : " 这一项"}，修改前先备份。`
                  : `会在 ${shortPath(client.file)} 添加 every-free-api MCP 服务${legacy.length ? `，替换旧条目 ${legacy.join("、")}` : ""}，修改前先备份，其他配置不动。`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={apply}>{installed ? "卸载" : "安装"}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <ImportMcpDialog client={client.id}>
          <Button variant="outline" disabled={!client.supported || !client.configDirExists} aria-label={`从 ${client.label} 导入已有 MCP`}>
            <ImportIcon />
            导入已有 MCP{importable ? `（${importable}）` : ""}
          </Button>
        </ImportMcpDialog>
        <RestoreDialog client={client} onChanged={onChanged} />
      </CardFooter>
    </Card>
  )
}

export function ClientsPage() {
  const q = useCli(["clients"], api.clients)
  const providers = useCli(["providers"], api.providers)
  const hasUsableProvider = providers.data == null || providers.data.some(usableProvider)
  return (
    <Page
      title="客户端"
      description="把 Every Free API 作为 MCP 服务装进 Claude Code、Codex 和 Pi。装好后 Agent 通过 search_tools / call_tool 使用所有供应商。"
      actions={<ReloadButton onClick={q.reload} loading={q.loading} />}
    >
      <QueryState loading={q.loading} error={q.error} hasData={q.data != null}>
        <div className="grid gap-4 lg:grid-cols-3">
          {(q.data ?? []).map((c) => (
            <ClientCard key={c.id} client={c} onChanged={q.reload} hasUsableProvider={hasUsableProvider} />
          ))}
        </div>
      </QueryState>
    </Page>
  )
}
