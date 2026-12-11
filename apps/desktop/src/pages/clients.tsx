import { useState } from "react"
import { CopyIcon, DownloadIcon, HistoryIcon, ImportIcon, TerminalSquareIcon, Trash2Icon } from "lucide-react"
import { Trans, useTranslation } from "react-i18next"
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

const KNOWN_CLIENTS = new Set(["claude", "codex", "pi"])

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
  const { t } = useTranslation()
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
      toast.success(t("clients.restore.done", { client: client.label }), {
        description: `${shortPath(r.file)} ← ${baseName(r.from)}${r.previous ? t("clients.restore.savedPrevious", { file: baseName(r.previous) }) : ""}${t("clients.restartHint", { client: client.label })}`,
      })
      setOpen(false)
      setPicked(null)
      onChanged()
    } catch (e) {
      toast.error(t("clients.restore.failed"), { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {openProp === undefined ? (
        <DialogTrigger asChild>
          <Button variant="ghost" disabled={client.backups === 0} aria-label={t("clients.restore.title", { client: client.label })}>
            <HistoryIcon />
            {t("clients.restore.button")}
          </Button>
        </DialogTrigger>
      ) : null}
      <DialogContent className="sm:max-w-lg [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>{t("clients.restore.title", { client: client.label })}</DialogTitle>
          <DialogDescription>
            <Trans
              i18nKey="clients.restore.description"
              values={{ file: shortPath(client.file) }}
              components={{ path: <span className="font-mono break-all" /> }}
            />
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
                      {i === 0 ? <Badge variant="secondary">{t("clients.restore.latest")}</Badge> : null}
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
            <Button variant="outline">{t("common.cancel")}</Button>
          </DialogClose>
          <Button onClick={restore} disabled={!from || busy}>
            {busy ? <Spinner /> : null}
            {t("clients.restore.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A path shortened to ~/…, full path in a tooltip, plus a copy button. */
function PathLine({ label, value, mono = true, what }: { label: string; value: string; mono?: boolean; what: string }) {
  const { t } = useTranslation()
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
      <Button variant="ghost" size="icon-xs" onClick={() => copyText(value, what)} aria-label={t("clients.copy", { what })}>
        <CopyIcon />
      </Button>
    </div>
  )
}

function ClientCard({ client, onChanged, hasUsableProvider }: { client: ClientStatus; onChanged: () => void; hasUsableProvider: boolean }) {
  const { t } = useTranslation()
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
      if (!r.changed) toast.info(installed ? t("clients.toast.notInstalled") : t("clients.toast.alreadyInstalled"), { description: r.file })
      else
        toast.success(installed ? t("clients.toast.uninstalled", { client: client.label }) : t("clients.toast.installed", { client: client.label }), {
          description: `${shortPath(r.file)}${r.removedLegacy?.length ? t("clients.toast.removedLegacy", { names: r.removedLegacy.join(t("common.listSep")) }) : ""}${r.backup ? t("clients.toast.backup", { file: baseName(r.backup) }) : ""}${t("clients.restartHint", { client: client.label })}`,
        })
      onChanged()
    } catch (e) {
      toast.error(t("common.actionFailed"), { description: errorText(e) })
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
        <CardDescription>{`${KNOWN_CLIENTS.has(client.id) ? t(`clients.description.${client.id}`) : ""}${t("clients.autoBackup")}`}</CardDescription>
        <CardAction>
          {client.installed === null ? (
            <Badge variant="destructive">{t("clients.status.error")}</Badge>
          ) : installed ? (
            <Badge>{t("clients.status.installed")}</Badge>
          ) : (
            <Badge variant="secondary">{t("clients.status.notInstalled")}</Badge>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-2 text-xs text-muted-foreground">
        <PathLine label={t("clients.configFile")} value={client.file} what={t("clients.configPath")} />
        {client.entry ? (
          <div className="truncate font-mono" title={[client.entry.command, ...client.entry.args].join(" ")}>
            {client.entry.command} {client.entry.args.join(" ")}
          </div>
        ) : null}
        <PathLine label={t("clients.checkCommand")} value={client.checkCommand} mono={false} what={t("clients.checkCommandWhat")} />
        <div>
          {t("clients.backups", { count: client.backups })}
          {importable ? ` · ${t("clients.importable", { count: importable })}` : ""}
        </div>
        {(installed || justInstalled) && !hasUsableProvider ? (
          <Alert>
            <AlertDescription>
              <Trans
                i18nKey="clients.addProviderHint"
                values={{ client: client.label }}
                components={{ link: <a href="#providers" className="underline underline-offset-4" /> }}
              />
            </AlertDescription>
          </Alert>
        ) : null}
        {legacy.length && !client.error ? (
          <Alert>
            <AlertDescription>
              {t(installed ? "clients.legacy.uninstall" : "clients.legacy.install", { names: legacy.join(t("common.listSep")) })}
            </AlertDescription>
          </Alert>
        ) : null}
        {client.error ? (
          <Alert variant="destructive">
            <AlertDescription>{client.error}</AlertDescription>
          </Alert>
        ) : !client.configDirExists && !installed ? (
          <Alert>
            <AlertDescription>{t("clients.noConfigDir", { client: client.label })}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant={installed ? "outline" : "default"} disabled={!canWrite || busy} aria-label={t(installed ? "clients.uninstallAria" : "clients.installAria", { client: client.label })}>
              {busy ? <Spinner /> : installed ? <Trash2Icon /> : <DownloadIcon />}
              {installed ? t("clients.uninstall") : t("clients.install")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t(installed ? "clients.confirm.uninstallTitle" : "clients.confirm.installTitle", { client: client.label })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  installed
                    ? legacy.length
                      ? "clients.confirm.uninstallLegacy"
                      : "clients.confirm.uninstall"
                    : legacy.length
                      ? "clients.confirm.installLegacy"
                      : "clients.confirm.install",
                  { file: shortPath(client.file), names: legacy.join(t("common.listSep")) },
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={apply}>{installed ? t("clients.uninstall") : t("clients.confirm.installAction")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <ImportMcpDialog client={client.id}>
          <Button variant="outline" disabled={!client.supported || !client.configDirExists} aria-label={t("clients.importAria", { client: client.label })}>
            <ImportIcon />
            {importable ? t("clients.importCount", { count: importable }) : t("clients.import")}
          </Button>
        </ImportMcpDialog>
        <RestoreDialog client={client} onChanged={onChanged} />
      </CardFooter>
    </Card>
  )
}

export function ClientsPage() {
  const { t } = useTranslation()
  const q = useCli(["clients"], api.clients)
  const providers = useCli(["providers"], api.providers)
  const hasUsableProvider = providers.data == null || providers.data.some(usableProvider)
  return (
    <Page
      title={t("nav.clients.title")}
      description={t("clients.pageDescription")}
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
