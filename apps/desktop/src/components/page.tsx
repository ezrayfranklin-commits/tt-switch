import { createContext, useContext, type ReactNode } from "react"
import { AlertCircleIcon, RefreshCwIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { BlurFade } from "@/components/ui/blur-fade"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

/** True inside the app shell, whose top bar already shows the page title next to the back arrow. */
export const InShellContext = createContext(false)

/** Page layout: title row plus content. Composition of library parts only. */
export function Page({
  title,
  description,
  actions,
  children,
}: {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
}) {
  const inShell = useContext(InShellContext)
  return (
    <div className="flex flex-col gap-6 p-6">
      <BlurFade duration={0.25} inView={false}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            {inShell ? null : <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>}
            {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      </BlurFade>
      {children}
    </div>
  )
}

export function ReloadButton({ onClick, loading }: { onClick: () => void; loading?: boolean }) {
  const { t } = useTranslation()
  return (
    <Button variant="outline" size="sm" onClick={onClick} disabled={loading}>
      <RefreshCwIcon className={loading ? "animate-spin" : undefined} />
      {t("common.refresh")}
    </Button>
  )
}

/** Loading skeleton or error alert for a CLI query; renders children once data is there. */
export function QueryState({
  loading,
  error,
  hasData,
  children,
}: {
  loading: boolean
  error: string | null
  hasData: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  if (error)
    return (
      <Alert variant="destructive">
        <AlertCircleIcon />
        <AlertTitle>{t("common.loadFailed")}</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    )
  if (loading && !hasData)
    return (
      <div className="space-y-3" data-testid="loading">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-2/3" />
      </div>
    )
  return <>{children}</>
}
