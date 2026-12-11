import { useState, type FormEvent } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { errorText } from "@/hooks/use-cli"
import { api, type BudgetView, type BudgetWindow } from "@/lib/api"
import { WINDOW_LABEL } from "@/lib/labels"

function parseUsd(s: string): number | null | "invalid" {
  if (!s.trim()) return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : "invalid"
}

type Props = { budget: BudgetView | null; onSaved: () => void }

/** Global budget caps. Empty field = no cap. Saves through `tt-switch budget set`. */
export function BudgetForm(props: Props) {
  const b = props.budget
  // Remount when the saved values change so the fields start from them.
  return <BudgetFields key={b ? `${b.maxTotalUsd}|${b.maxPerCallUsd}|${b.window}` : "none"} {...props} />
}

function BudgetFields({ budget, onSaved }: Props) {
  const [total, setTotal] = useState(budget?.maxTotalUsd == null ? "" : String(budget.maxTotalUsd))
  const [perCall, setPerCall] = useState(budget?.maxPerCallUsd == null ? "" : String(budget.maxPerCallUsd))
  const [window, setWindow] = useState<BudgetWindow>(budget?.window ?? "month")
  const [saving, setSaving] = useState(false)
  const { t } = useTranslation()

  const tot = parseUsd(total)
  const p = parseUsd(perCall)
  const invalid = tot === "invalid" || p === "invalid"

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (invalid) return
    setSaving(true)
    try {
      await api.setBudget({ maxTotalUsd: tot, maxPerCallUsd: p, window })
      toast.success(t("budget.saved"))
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
        <div className="grid gap-4 sm:grid-cols-3">
          <Field data-invalid={tot === "invalid" || undefined}>
            <FieldLabel htmlFor="budget-total">{t("budget.total")}</FieldLabel>
            <InputGroup>
              <InputGroupAddon>$</InputGroupAddon>
              <InputGroupInput
                id="budget-total"
                inputMode="decimal"
                placeholder={t("budget.noLimit")}
                value={total}
                onChange={(e) => setTotal(e.target.value)}
                aria-invalid={tot === "invalid"}
              />
            </InputGroup>
          </Field>
          <Field>
            <FieldLabel htmlFor="budget-window">{t("budget.window")}</FieldLabel>
            <Select value={window} onValueChange={(v) => setWindow(v as BudgetWindow)}>
              <SelectTrigger id="budget-window" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(WINDOW_LABEL) as BudgetWindow[]).map((w) => (
                  <SelectItem key={w} value={w}>
                    {WINDOW_LABEL[w]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field data-invalid={p === "invalid" || undefined}>
            <FieldLabel htmlFor="budget-per-call">{t("budget.perCall")}</FieldLabel>
            <InputGroup>
              <InputGroupAddon>$</InputGroupAddon>
              <InputGroupInput
                id="budget-per-call"
                inputMode="decimal"
                placeholder={t("budget.noLimit")}
                value={perCall}
                onChange={(e) => setPerCall(e.target.value)}
                aria-invalid={p === "invalid"}
              />
            </InputGroup>
          </Field>
        </div>
        <FieldDescription>
          {t("budget.hint")}
        </FieldDescription>
        <div>
          <Button type="submit" disabled={saving || invalid}>
            {saving ? <Spinner /> : null}
            {t("budget.save")}
          </Button>
        </div>
      </FieldGroup>
    </form>
  )
}
