import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { CheckIcon, CopyIcon, HistoryIcon, ImportIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import { ImportMcpDialog } from "@/components/import-mcp-dialog"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { errorText, useCli } from "@/hooks/use-cli"
import { api, type ClientStatus } from "@/lib/api"
import { copyText, shortPath } from "@/lib/paths"
import { cn } from "@/lib/utils"
import { baseName, RestoreDialog } from "@/pages/clients"

type CapsuleState = "installed" | "detected" | "missing" | "error"

function stateOf(c: ClientStatus): CapsuleState {
  if (c.installed === true) return "installed"
  if (c.installed === null || c.error) return "error"
  return c.supported && c.configDirExists ? "detected" : "missing"
}

/** What to tell the user once Every Free API is in a client. */
export const connectedText = (label: string) => `已接入 ${label}，重启 ${label} 后直接让它搜/调用工具即可。`

const parentDir = (file: string) => shortPath(file.replace(/[\\/][^\\/]*$/, "") || file)

/**
 * Claude Code / Codex / Pi as separate capsules in the top bar. Unlike CC Switch's app switcher they are not tabs:
 * each shows whether that client is connected, several can be green at once, and all share the same providers.
 * Detected but not connected: one click writes the MCP entry (the CLI backs the file up first).
 * Connected: a green dot; the popover has the config path, the restart hint, import, restore and uninstall.
 * Not found: greyed out; the popover says which config folder is missing.
 */
export function ClientCapsules() {
  const q = useCli(["clients"], api.clients)
  if (!q.data) return null
  return (
    <div role="group" aria-label="接入 AI 客户端" className="flex items-center gap-1.5">
      <span className="mr-0.5 text-xs text-muted-foreground">接入</span>
      {q.data.map((c) => (
        <Capsule key={c.id} client={c} />
      ))}
    </div>
  )
}

function Capsule({ client }: { client: ClientStatus }) {
  const qc = useQueryClient()
  const state = stateOf(client)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [dialog, setDialog] = useState<"import" | "restore" | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ["clients"] })

  async function install() {
    setBusy(true)
    try {
      const r = await api.install(client.id)
      if (!r.changed) toast.info(`${client.label} 已经接入过了`)
      else
        toast.success(connectedText(client.label), {
          description: r.backup ? `修改前已备份 ${shortPath(r.file)}（${baseName(r.backup)}）。` : shortPath(r.file),
        })
      await refresh()
    } catch (e) {
      toast.error(`没能接入 ${client.label}`, { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  async function uninstall() {
    setBusy(true)
    try {
      const r = await api.uninstall(client.id)
      toast.success(`已从 ${client.label} 移除`, {
        description: `${r.backup ? `修改前已备份（${baseName(r.backup)}），可在这里恢复。` : ""}重启 ${client.label} 后生效。`,
      })
      setOpen(false)
      await refresh()
    } catch (e) {
      toast.error("移除失败", { description: errorText(e) })
    } finally {
      setBusy(false)
      setConfirmUninstall(false)
    }
  }

  const aria =
    state === "installed"
      ? `${client.label}：已接入`
      : state === "detected"
        ? `接入 ${client.label}`
        : state === "missing"
          ? `${client.label}：未检测到`
          : `${client.label}：读取失败`

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o)
          if (!o) setConfirmUninstall(false)
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={aria}
            title={state === "detected" ? `点击接入 ${client.label}（自动备份配置）` : undefined}
            disabled={busy}
            onClick={(e) => {
              // A detected client installs on click; the popover is only for the other states.
              if (state === "detected") {
                e.preventDefault()
                void install()
              }
            }}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
              state === "installed" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-300",
              state === "detected" &&
                "border-dashed border-muted-foreground/40 text-foreground hover:border-blue-400 hover:bg-blue-500/10 hover:text-blue-600 dark:hover:text-blue-400",
              state === "missing" && "border-dashed border-muted-foreground/20 text-muted-foreground/60 hover:bg-muted/60",
              state === "error" && "border-amber-500/40 text-amber-700 hover:bg-amber-500/10 dark:text-amber-400",
              open && "ring-2 ring-ring/30"
            )}
          >
            {busy ? (
              <Spinner className="size-3" />
            ) : state === "installed" ? (
              <CheckIcon aria-hidden className="size-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : state === "detected" ? (
              <PlusIcon aria-hidden className="size-3.5 text-blue-500" />
            ) : (
              <span aria-hidden className={cn("size-2 rounded-full", state === "error" ? "bg-amber-500" : "bg-muted-foreground/30")} />
            )}
            {client.label}
            {state === "missing" ? <span className="text-xs font-normal">未检测到</span> : null}
          </button>
        </PopoverTrigger>
        <PopoverContent align="center" className="w-80" aria-label={`${client.label} 接入状态`}>
          {state === "installed" ? (
            <>
              <PopoverHeader>
                <PopoverTitle className="flex items-center gap-2">
                  <span aria-hidden className="size-2 rounded-full bg-emerald-500" />
                  已接入 {client.label}
                </PopoverTitle>
                <PopoverDescription className="text-xs">重启 {client.label} 后生效，之后直接让它搜工具或调用 API。</PopoverDescription>
              </PopoverHeader>
              <div className="flex min-w-0 items-center gap-1 rounded-md bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
                <span className="shrink-0">配置</span>
                <span className="min-w-0 flex-1 truncate font-mono" title={client.file}>
                  {shortPath(client.file)}
                </span>
                <Button variant="ghost" size="icon-xs" aria-label="复制配置文件路径" onClick={() => copyText(client.file, "配置文件路径")}>
                  <CopyIcon />
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setOpen(false)
                    setDialog("import")
                  }}
                >
                  <ImportIcon />
                  导入 MCP
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={client.backups === 0}
                  onClick={() => {
                    setOpen(false)
                    setDialog("restore")
                  }}
                >
                  <HistoryIcon />
                  恢复备份
                </Button>
                <Button
                  size="sm"
                  variant={confirmUninstall ? "destructive" : "ghost"}
                  className={cn(!confirmUninstall && "text-muted-foreground hover:text-destructive")}
                  disabled={busy}
                  onClick={() => (confirmUninstall ? void uninstall() : setConfirmUninstall(true))}
                >
                  {busy ? <Spinner /> : <Trash2Icon />}
                  {confirmUninstall ? "确认移除" : "移除"}
                </Button>
              </div>
              {confirmUninstall ? (
                <p className="text-xs text-muted-foreground">只删除 {client.label} 配置里的 every-free-api 这一项，修改前自动备份。</p>
              ) : null}
            </>
          ) : state === "missing" ? (
            <PopoverHeader>
              <PopoverTitle>未检测到 {client.label}</PopoverTitle>
              <PopoverDescription className="text-xs">
                没找到它的配置目录 <span className="font-mono break-all">{parentDir(client.file)}</span>。装好 {client.label} 并打开一次后，这里就能一键接入。
              </PopoverDescription>
            </PopoverHeader>
          ) : (
            <PopoverHeader>
              <PopoverTitle>读不了 {client.label} 的配置</PopoverTitle>
              <PopoverDescription className="text-xs break-all">{client.error ?? shortPath(client.file)}</PopoverDescription>
              <Button size="sm" variant="outline" className="mt-2 self-start" asChild>
                <a href="#clients" onClick={() => setOpen(false)}>
                  查看详情
                </a>
              </Button>
            </PopoverHeader>
          )}
        </PopoverContent>
      </Popover>
      {state === "installed" ? (
        <>
          <ImportMcpDialog client={client.id} open={dialog === "import"} onOpenChange={(o) => setDialog(o ? "import" : null)} />
          <RestoreDialog client={client} onChanged={() => void refresh()} open={dialog === "restore"} onOpenChange={(o) => setDialog(o ? "restore" : null)} />
        </>
      ) : null}
    </>
  )
}
