import { useState, type FormEvent } from "react"
import { ExternalLinkIcon, EyeIcon, EyeOffIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { BudgetForm } from "@/components/budget-form"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { errorText } from "@/hooks/use-cli"
import { formatUsd } from "@/lib/format"
import { api, usd, type BudgetView, type Candidate, type ProviderStatus } from "@/lib/api"
import { QUICK_CAPS_USD, type RouteFix } from "@/lib/labels"

export type RouteFixTarget = { fix: RouteFix; candidate: Candidate; provider: ProviderStatus | null }

type Props = {
  target: RouteFixTarget | null
  budget: BudgetView | null
  onClose: () => void
  /** Called after a save; the caller re-runs the comparison in place. */
  onSaved: (providerId: string) => void
}

/** Quick fixes from a comparison row: fill in the key, allow paid calls, or raise a cap. Only that setting changes. */
export function RouteFixDialog({ target, budget, onClose, onSaved }: Props) {
  const { t } = useTranslation()
  const c = target?.candidate
  const name = target?.provider?.name ?? c?.provider ?? ""
  return (
    <Dialog open={target != null} onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className={target?.fix === "cap" ? "sm:max-w-2xl" : "sm:max-w-md"}>
        {target && c ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {t(`routeFix.title.${target.fix}`)} · {name}
              </DialogTitle>
              <DialogDescription>
                {t("routeFix.description", { tool: c.tool, price: usd(c.priceUsd) })}
              </DialogDescription>
            </DialogHeader>
            {target.fix === "key" ? (
              <KeyForm key={c.provider} provider={target.provider} id={c.provider} onSaved={() => onSaved(c.provider)} onCancel={onClose} />
            ) : (
              <CapForm
                key={`${target.fix}:${c.provider}`}
                fix={target.fix}
                id={c.provider}
                provider={target.provider}
                price={c.priceUsd}
                budget={budget}
                onSaved={() => onSaved(c.provider)}
                onCancel={onClose}
              />
            )}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function KeyForm({ id, provider, onSaved, onCancel }: { id: string; provider: ProviderStatus | null; onSaved: () => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const [key, setKey] = useState("")
  const [show, setShow] = useState(false)
  const [saving, setSaving] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!key.trim()) return
    setSaving(true)
    try {
      const p = await api.setKey(id, key.trim())
      setKey("")
      toast.success(t("routeFix.keySaved"), { description: p.keyHint ? t("routeFix.keyToast", { name: p.name, hint: p.keyHint }) : p.name })
      onSaved()
    } catch (err) {
      toast.error(t("common.saveFailed"), { description: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <FieldGroup>
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="fix-key">API Key</FieldLabel>
            {provider?.signupUrl ? (
              <Button asChild variant="link" size="xs" className="h-auto px-0">
                <a href={provider.signupUrl} target="_blank" rel="noreferrer">
                  {t("routeFix.getKey", { name: provider.name })}
                  <ExternalLinkIcon />
                </a>
              </Button>
            ) : null}
          </div>
          <InputGroup>
            <InputGroupInput
              id="fix-key"
              type={show ? "text" : "password"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={t("editor.key.paste")}
              autoFocus
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-1p-ignore
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" onClick={() => setShow((s) => !s)} aria-label={show ? t("editor.key.hide") : t("editor.key.show")} disabled={!key}>
                {show ? <EyeOffIcon /> : <EyeIcon />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <FieldDescription>{t("routeFix.keyHint")}</FieldDescription>
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={saving || !key.trim()}>
            {saving ? <Spinner /> : null}
            {t("routeFix.saveAndCompare")}
          </Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}

function CapForm(p: {
  fix: Exclude<RouteFix, "key">
  id: string
  provider: ProviderStatus | null
  price: number | null
  budget: BudgetView | null
  onSaved: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const current = p.provider?.paidAllowed ? p.provider.maxCostPerCallUsd : null
  const suggested = p.price != null ? Math.max(p.price, current ?? 0) : null
  const [cap, setCap] = useState(String(p.fix === "cap" ? (suggested ?? current ?? "") : (current ?? suggested ?? "")))
  const [saving, setSaving] = useState(false)
  const n = Number(cap)
  const invalid = !cap.trim() || !Number.isFinite(n) || n < 0

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (invalid) return
    setSaving(true)
    try {
      await api.allowPaid(p.id, n)
      toast.success(p.fix === "paid" ? t("routeFix.paidOn") : t("routeFix.capSaved"), {
        description: t("routeFix.capToast", { name: p.provider?.name ?? p.id, cap: usd(n) }),
      })
      p.onSaved()
    } catch (err) {
      toast.error(t("common.saveFailed"), { description: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={submit}>
        <FieldGroup>
          <Field data-invalid={(cap.trim() && invalid) || undefined}>
            <FieldLabel htmlFor="fix-cap">{t("routeFix.capLabel", { name: p.provider?.name ?? p.id })}</FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <InputGroup className="w-32">
                <InputGroupAddon>$</InputGroupAddon>
                <InputGroupInput id="fix-cap" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} placeholder="0.05" />
              </InputGroup>
              {QUICK_CAPS_USD.map((v) => (
                <Button key={v} type="button" size="xs" variant="outline" onClick={() => setCap(String(v))}>
                  {formatUsd(v)}
                </Button>
              ))}
            </div>
            <FieldDescription>
              {p.fix === "paid"
                ? t("routeFix.paidHint")
                : t("routeFix.capHint", { current: current == null ? t("routeFix.notSet") : usd(current), price: usd(p.price) })}
            </FieldDescription>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={p.onCancel}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={saving || invalid}>
              {saving ? <Spinner /> : null}
              {p.fix === "paid" ? t("routeFix.enableAndCompare") : t("routeFix.saveAndCompare")}
            </Button>
          </DialogFooter>
        </FieldGroup>
      </form>
      {p.fix === "cap" ? (
        <>
          <Separator />
          <div className="space-y-2">
            <div className="text-sm font-medium">{t("routeFix.globalBudget")}</div>
            <p className="text-xs text-muted-foreground">{t("routeFix.globalHint")}</p>
            <BudgetForm budget={p.budget} onSaved={p.onSaved} />
          </div>
        </>
      ) : null}
    </div>
  )
}
