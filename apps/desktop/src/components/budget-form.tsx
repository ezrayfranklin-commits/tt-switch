import { useState, type FormEvent } from "react"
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

/** Global budget caps. Empty field = no cap. Saves through `every-free-api budget set`. */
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

  const t = parseUsd(total)
  const p = parseUsd(perCall)
  const invalid = t === "invalid" || p === "invalid"

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (invalid) return
    setSaving(true)
    try {
      await api.setBudget({ maxTotalUsd: t, maxPerCallUsd: p, window })
      toast.success("预算已保存")
      onSaved()
    } catch (err) {
      toast.error("保存失败", { description: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field data-invalid={t === "invalid" || undefined}>
            <FieldLabel htmlFor="budget-total">总预算上限</FieldLabel>
            <InputGroup>
              <InputGroupAddon>$</InputGroupAddon>
              <InputGroupInput
                id="budget-total"
                inputMode="decimal"
                placeholder="不限"
                value={total}
                onChange={(e) => setTotal(e.target.value)}
                aria-invalid={t === "invalid"}
              />
            </InputGroup>
          </Field>
          <Field>
            <FieldLabel htmlFor="budget-window">统计周期</FieldLabel>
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
            <FieldLabel htmlFor="budget-per-call">单次调用上限</FieldLabel>
            <InputGroup>
              <InputGroupAddon>$</InputGroupAddon>
              <InputGroupInput
                id="budget-per-call"
                inputMode="decimal"
                placeholder="不限"
                value={perCall}
                onChange={(e) => setPerCall(e.target.value)}
                aria-invalid={p === "invalid"}
              />
            </InputGroup>
          </Field>
        </div>
        <FieldDescription>
          留空表示不设上限。这是全局上限，叠加在每个供应商自己的单次上限之上；超出预算的付费调用会被拦下。
        </FieldDescription>
        <div>
          <Button type="submit" disabled={saving || invalid}>
            {saving ? <Spinner /> : null}
            保存预算
          </Button>
        </div>
      </FieldGroup>
    </form>
  )
}
