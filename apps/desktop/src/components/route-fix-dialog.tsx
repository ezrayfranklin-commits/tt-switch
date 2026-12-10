import { useState, type FormEvent } from "react"
import { ExternalLinkIcon, EyeIcon, EyeOffIcon } from "lucide-react"
import { toast } from "sonner"

import { BudgetForm } from "@/components/budget-form"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { errorText } from "@/hooks/use-cli"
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

const TITLE: Record<RouteFix, string> = { key: "填写 Key", paid: "开启付费授权", cap: "调整上限" }

/** Quick fixes from a comparison row: fill in the key, allow paid calls, or raise a cap. Only that setting changes. */
export function RouteFixDialog({ target, budget, onClose, onSaved }: Props) {
  const c = target?.candidate
  const name = target?.provider?.name ?? c?.provider ?? ""
  return (
    <Dialog open={target != null} onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className={target?.fix === "cap" ? "sm:max-w-2xl" : "sm:max-w-md"}>
        {target && c ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {TITLE[target.fix]} · {name}
              </DialogTitle>
              <DialogDescription>
                {c.tool} · 单价 {usd(c.priceUsd)}。保存后会马上重新比价，不用离开这个页面。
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
      toast.success("Key 已保存", { description: p.keyHint ? `${p.name}：${p.keyHint}` : p.name })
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
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="fix-key">API Key</FieldLabel>
            {provider?.signupUrl ? (
              <Button asChild variant="link" size="xs" className="h-auto px-0">
                <a href={provider.signupUrl} target="_blank" rel="noreferrer">
                  去 {provider.name} 获取 Key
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
              placeholder="粘贴 API Key"
              autoFocus
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-1p-ignore
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" onClick={() => setShow((s) => !s)} aria-label={show ? "隐藏 Key" : "显示 Key"} disabled={!key}>
                {show ? <EyeOffIcon /> : <EyeIcon />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <FieldDescription>只保存在本机（仅你的账户可读），界面只显示末 4 位。其他设置保持不变。</FieldDescription>
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button type="submit" disabled={saving || !key.trim()}>
            {saving ? <Spinner /> : null}
            保存并重新比价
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
      toast.success(p.fix === "paid" ? "已开启付费调用" : "单次上限已保存", { description: `${p.provider?.name ?? p.id}：每次最多 ${usd(n)}` })
      p.onSaved()
    } catch (err) {
      toast.error("保存失败", { description: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={submit}>
        <FieldGroup>
          <Field data-invalid={(cap.trim() && invalid) || undefined}>
            <FieldLabel htmlFor="fix-cap">{p.provider?.name ?? p.id} 单次调用上限（美元）</FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <InputGroup className="w-32">
                <InputGroupAddon>$</InputGroupAddon>
                <InputGroupInput id="fix-cap" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} placeholder="0.05" />
              </InputGroup>
              {QUICK_CAPS_USD.map((v) => (
                <Button key={v} type="button" size="xs" variant="outline" onClick={() => setCap(String(v))}>
                  ${v}
                </Button>
              ))}
            </div>
            <FieldDescription>
              {p.fix === "paid"
                ? "开启后，这个供应商的付费工具可以被调用，但每次价格不能超过这个上限；价格未知的工具仍然一律拦截。"
                : `当前上限 ${current == null ? "未设置" : usd(current)}。上限需要不低于单价 ${usd(p.price)} 才能调用。`}
            </FieldDescription>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={p.onCancel}>
              取消
            </Button>
            <Button type="submit" disabled={saving || invalid}>
              {saving ? <Spinner /> : null}
              {p.fix === "paid" ? "开启并重新比价" : "保存并重新比价"}
            </Button>
          </DialogFooter>
        </FieldGroup>
      </form>
      {p.fix === "cap" ? (
        <>
          <Separator />
          <div className="space-y-2">
            <div className="text-sm font-medium">全局预算</div>
            <p className="text-xs text-muted-foreground">超出全局单次上限或剩余总预算时，也会显示「超出上限」。</p>
            <BudgetForm budget={p.budget} onSaved={p.onSaved} />
          </div>
        </>
      ) : null}
    </div>
  )
}
