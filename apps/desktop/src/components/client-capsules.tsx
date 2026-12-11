import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { CheckIcon, CopyIcon, HistoryIcon, ImportIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ImportMcpDialog } from "@/components/import-mcp-dialog"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { errorText, useCli } from "@/hooks/use-cli"
import i18n from "@/i18n"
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

/** What to tell the user once TT Switch is in a client. */
export const connectedText = (label: string) => i18n.t("capsules.connected", { client: label })

const parentDir = (file: string) => shortPath(file.replace(/[\\/][^\\/]*$/, "") || file)

/**
 * Claude Code / Codex / Pi as separate capsules in the top bar. Unlike CC Switch's app switcher they are not tabs:
 * each shows whether that client is connected, several can be green at once, and all share the same providers.
 * Detected but not connected: one click writes the MCP entry (the CLI backs the file up first).
 * Connected: a green dot; the popover has the config path, the restart hint, import, restore and uninstall.
 * Not found: greyed out; the popover says which config folder is missing.
 */
export function ClientCapsules() {
  const { t } = useTranslation()
  const q = useCli(["clients"], api.clients)
  if (!q.data) return null
  return (
    <div role="group" aria-label={t("capsules.groupAria")} className="flex items-center gap-1.5">
      <span className="mr-0.5 text-xs text-muted-foreground">{t("capsules.label")}</span>
      {q.data.map((c) => (
        <Capsule key={c.id} client={c} />
      ))}
    </div>
  )
}

function Capsule({ client }: { client: ClientStatus }) {
  const { t } = useTranslation()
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
      if (!r.changed) toast.info(t("capsules.already", { client: client.label }))
      else
        toast.success(connectedText(client.label), {
          description: r.backup ? t("capsules.backedUp", { file: shortPath(r.file), backup: baseName(r.backup) }) : shortPath(r.file),
        })
      await refresh()
    } catch (e) {
      toast.error(t("capsules.installFailed", { client: client.label }), { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  async function uninstall() {
    setBusy(true)
    try {
      const r = await api.uninstall(client.id)
      toast.success(t("capsules.removed", { client: client.label }), {
        description: `${r.backup ? t("capsules.removedBackup", { backup: baseName(r.backup) }) : ""}${t("capsules.restart", { client: client.label })}`,
      })
      setOpen(false)
      await refresh()
    } catch (e) {
      toast.error(t("capsules.removeFailed"), { description: errorText(e) })
    } finally {
      setBusy(false)
      setConfirmUninstall(false)
    }
  }

  const aria =
    state === "installed"
      ? t("capsules.aria.installed", { client: client.label })
      : state === "detected"
        ? t("capsules.aria.detected", { client: client.label })
        : state === "missing"
          ? t("capsules.aria.missing", { client: client.label })
          : t("capsules.aria.error", { client: client.label })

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
            title={state === "detected" ? t("capsules.clickToConnect", { client: client.label }) : undefined}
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
            {state === "missing" ? <span className="text-xs font-normal">{t("capsules.notFound")}</span> : null}
          </button>
        </PopoverTrigger>
        <PopoverContent align="center" className="w-80" aria-label={t("capsules.statusAria", { client: client.label })}>
          {state === "installed" ? (
            <>
              <PopoverHeader>
                <PopoverTitle className="flex items-center gap-2">
                  <span aria-hidden className="size-2 rounded-full bg-emerald-500" />
                  {t("capsules.installedTitle", { client: client.label })}
                </PopoverTitle>
                <PopoverDescription className="text-xs">{t("capsules.installedHint", { client: client.label })}</PopoverDescription>
              </PopoverHeader>
              <div className="flex min-w-0 items-center gap-1 rounded-md bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
                <span className="shrink-0">{t("capsules.config")}</span>
                <span className="min-w-0 flex-1 truncate font-mono" title={client.file}>
                  {shortPath(client.file)}
                </span>
                <Button variant="ghost" size="icon-xs" aria-label={t("clients.copy", { what: t("clients.configPath") })} onClick={() => copyText(client.file, t("clients.configPath"))}>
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
                  {t("capsules.import")}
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
                  {t("clients.restore.button")}
                </Button>
                <Button
                  size="sm"
                  variant={confirmUninstall ? "destructive" : "ghost"}
                  className={cn(!confirmUninstall && "text-muted-foreground hover:text-destructive")}
                  disabled={busy}
                  onClick={() => (confirmUninstall ? void uninstall() : setConfirmUninstall(true))}
                >
                  {busy ? <Spinner /> : <Trash2Icon />}
                  {confirmUninstall ? t("capsules.confirmRemove") : t("capsules.remove")}
                </Button>
              </div>
              {confirmUninstall ? (
                <p className="text-xs text-muted-foreground">{t("capsules.removeHint", { client: client.label })}</p>
              ) : null}
            </>
          ) : state === "missing" ? (
            <PopoverHeader>
              <PopoverTitle>{t("capsules.missingTitle", { client: client.label })}</PopoverTitle>
              <PopoverDescription className="text-xs">
                <Trans
                  i18nKey="capsules.missingHint"
                  values={{ dir: parentDir(client.file), client: client.label }}
                  components={{ path: <span className="font-mono break-all" /> }}
                />
              </PopoverDescription>
            </PopoverHeader>
          ) : (
            <PopoverHeader>
              <PopoverTitle>{t("capsules.errorTitle", { client: client.label })}</PopoverTitle>
              <PopoverDescription className="text-xs break-all">{client.error ?? shortPath(client.file)}</PopoverDescription>
              <Button size="sm" variant="outline" className="mt-2 self-start" asChild>
                <a href="#clients" onClick={() => setOpen(false)}>
                  {t("capsules.details")}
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
