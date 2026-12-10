import { useState } from "react"

import { initialOf, PROVIDER_ICON } from "@/lib/provider-meta"
import { cn } from "@/lib/utils"

/** Rounded box with the platform's brand icon; falls back to the name's first letter (no icon, or it failed to load). */
export function ProviderIcon({ kind, name, size = "md", className }: { kind: string; name: string; size?: "md" | "lg"; className?: string }) {
  const [failed, setFailed] = useState(false)
  const src = failed ? undefined : PROVIDER_ICON[kind]
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center border bg-background",
        size === "lg" ? "size-20 rounded-2xl border-2 shadow-sm" : "size-10 rounded-xl",
        className,
      )}
      data-testid={`provider-icon-${kind}`}
    >
      {src ? (
        <img src={src} alt="" aria-hidden className={size === "lg" ? "size-12" : "size-6"} onError={() => setFailed(true)} draggable={false} />
      ) : (
        <span className={cn("font-semibold text-muted-foreground", size === "lg" ? "text-3xl" : "text-base")} aria-hidden>
          {initialOf(name)}
        </span>
      )}
    </div>
  )
}
