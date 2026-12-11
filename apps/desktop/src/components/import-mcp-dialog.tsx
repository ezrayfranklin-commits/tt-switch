import { useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"

import { QueryState } from "@/components/page"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { errorText, useCli } from "@/hooks/use-cli"
import i18n from "@/i18n"
import { api, type ClientId, type ClientStatus, type ImportReport, type ProviderStatus } from "@/lib/api"
import { shortPath } from "@/lib/paths"

export const CLIENT_LABEL: Record<ClientId, string> = { claude: "Claude Code", codex: "Codex", pi: "Pi" }

const SKIP_REASON: Array<[RegExp, string]> = [
  [/TT Switch itself/i, "self"],
  [/not found in/i, "notFound"],
  [/not supported/i, "unsupported"],
]

const skipReason = (r: string) => {
  const key = SKIP_REASON.find(([re]) => re.test(r))?.[1]
  return key ? i18n.t(`importMcp.skip.${key}`) : r
}

/** Dry-run preview of `import <client>`, shared by the client cards, the guide and this dialog. */
export function useImportPreview(client: ClientId, enabled = true) {
  return useCli(["import-preview", client], () => api.importPreview(client), { enabled })
}

/** Servers in the preview that are not providers yet (re-importing an existing one only updates it). */
export function newServers(report: ImportReport | null, providers: ProviderStatus[] | null) {
  const known = new Set((providers ?? []).map((p) => p.importedFrom).filter(Boolean))
  return (report?.imported ?? []).filter((i) => !known.has(i.from))
}

/**
 * Pick MCP servers from Claude Code / Codex / Pi and import them as providers.
 * With `client` the dialog is fixed to that client; otherwise the user picks one.
 * Without `children` there is no trigger: pass `open` / `onOpenChange` (opened from a popover or menu).
 */
export function ImportMcpDialog({
  client,
  clients,
  children,
  onImported,
  open: openProp,
  onOpenChange,
}: {
  client?: ClientId
  clients?: ClientStatus[]
  children?: ReactNode
  onImported?: () => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [openState, setOpenState] = useState(false)
  const open = openProp ?? openState
  const setOpen = onOpenChange ?? setOpenState
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent className="sm:max-w-lg">
        {open ? (
          <ImportBody
            fixed={client}
            clients={clients}
            onDone={() => {
              setOpen(false)
              onImported?.()
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ImportBody({ fixed, clients, onDone }: { fixed?: ClientId; clients?: ClientStatus[]; onDone: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const usable = (clients ?? []).filter((c) => c.supported && c.configDirExists).map((c) => c.id)
  const [client, setClient] = useState<ClientId>(fixed ?? usable[0] ?? "claude")
  const preview = useImportPreview(client)
  const providers = useCli(["providers"], api.providers)
  const fresh = newServers(preview.data, providers.data)
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [markFree, setMarkFree] = useState(false)
  const [busy, setBusy] = useState(false)
  const label = CLIENT_LABEL[client]
  const isPicked = (name: string, from: string) => picked[`${client}:${name}`] ?? fresh.some((f) => f.from === from)
  const chosen = (preview.data?.imported ?? []).filter((i) => isPicked(i.name, i.from))

  async function run() {
    setBusy(true)
    try {
      const r = await api.importServers(
        client,
        chosen.map((i) => i.name),
        markFree
      )
      toast.success(t("importMcp.done", { client: label, count: r.imported.length }), {
        description: markFree ? t("importMcp.doneFree") : t("importMcp.doneUnknown"),
      })
      await qc.invalidateQueries({ queryKey: ["providers"] })
      await qc.invalidateQueries({ queryKey: ["import-preview"] })
      onDone()
    } catch (e) {
      toast.error(t("settings.config.importFailed"), { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("clients.import")}</DialogTitle>
        <DialogDescription>{t("importMcp.description", { client: fixed ? label : t("importMcp.anyClient") })}</DialogDescription>
      </DialogHeader>
      {!fixed ? (
        <ToggleGroup type="single" variant="outline" size="sm" value={client} onValueChange={(v) => v && setClient(v as ClientId)}>
          {(["claude", "codex", "pi"] as const).map((c) => (
            <ToggleGroupItem key={c} value={c} disabled={clients != null && !usable.includes(c)}>
              {CLIENT_LABEL[c]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
      <QueryState loading={preview.loading} error={preview.error} hasData={preview.data != null}>
        {preview.data ? (
          <div className="space-y-3">
            <div className="text-xs text-muted-foreground">
              <Trans i18nKey="importMcp.readFrom" values={{ file: shortPath(preview.data.file) }} components={{ path: <span className="font-mono" /> }} />
            </div>
            {preview.data.imported.length === 0 ? (
              <Alert>
                <AlertDescription>{t("importMcp.none", { client: label })}</AlertDescription>
              </Alert>
            ) : (
              <ScrollArea className="max-h-64">
                <div className="space-y-2 pr-3">
                  {preview.data.imported.map((i) => {
                    const known = !fresh.some((f) => f.from === i.from)
                    const cbId = `import-${client}-${i.id}`
                    return (
                      <FieldLabel key={i.from} htmlFor={cbId}>
                        <Field orientation="horizontal">
                          <Checkbox
                            id={cbId}
                            checked={isPicked(i.name, i.from)}
                            onCheckedChange={(v) => setPicked((p) => ({ ...p, [`${client}:${i.name}`]: v === true }))}
                          />
                          <FieldContent>
                            <FieldTitle>
                              {i.name}
                              <Badge variant="outline">{i.transport === "stdio" ? t("importMcp.stdio") : i.transport.toUpperCase()}</Badge>
                              {known ? <Badge variant="secondary">{t("importMcp.known")}</Badge> : null}
                            </FieldTitle>
                            <FieldDescription className="text-xs">
                              {i.id === i.name ? (
                                t("importMcp.sameId")
                              ) : (
                                <Trans i18nKey="importMcp.asId" values={{ id: i.id }} components={{ id: <span className="font-mono" /> }} />
                              )}
                            </FieldDescription>
                          </FieldContent>
                        </Field>
                      </FieldLabel>
                    )
                  })}
                </div>
              </ScrollArea>
            )}
            {preview.data.skipped.length ? (
              <div className="space-y-1 text-xs text-muted-foreground">
                <div>{t("importMcp.skipped")}</div>
                {preview.data.skipped.map((s) => (
                  <div key={s.name}>
                    <span className="font-mono">{s.name}</span>{t("importMcp.skipSep")}{skipReason(s.reason)}
                  </div>
                ))}
              </div>
            ) : null}
            {preview.data.imported.length ? (
              <FieldLabel htmlFor="import-mark-free">
                <Field orientation="horizontal">
                  <Checkbox id="import-mark-free" checked={markFree} onCheckedChange={(v) => setMarkFree(v === true)} />
                  <FieldContent>
                    <FieldTitle>{t("importMcp.markFree")}</FieldTitle>
                    <FieldDescription>{t("importMcp.markFreeHint")}</FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
            ) : null}
          </div>
        ) : null}
      </QueryState>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">{t("common.cancel")}</Button>
        </DialogClose>
        <Button onClick={run} disabled={busy || chosen.length === 0}>
          {busy ? <Spinner /> : null}
          {chosen.length ? t("importMcp.importN", { count: chosen.length }) : t("importMcp.importNone")}
        </Button>
      </DialogFooter>
    </>
  )
}
