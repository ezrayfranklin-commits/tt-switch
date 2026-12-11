// Numbers, money and dates in the UI language (Intl with the active locale).
import i18n, { currentLocale } from "@/i18n"

/** "$0.04" / "$1,234.5": US dollars with up to `digits` decimals, trailing zeros dropped. */
export function formatUsd(v: number, digits = 6): string {
  return new Intl.NumberFormat(currentLocale(), {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(v)
}

/** Dollars with exactly two decimals, e.g. a balance or the amount spent: "$12.30". */
export const formatUsd2 = (v: number): string =>
  new Intl.NumberFormat(currentLocale(), { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)

/** A plain number with digit grouping, e.g. 1,234. */
export const formatNumber = (v: number, maxDigits = 2): string => new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: maxDigits }).format(v)

/** Date and time of a log row, 24-hour clock. */
export const formatDateTime = (d: Date | string | number): string =>
  new Date(d).toLocaleString(currentLocale(), { hour12: false })

/** "09:05" / "9:05 AM". */
export const formatTime = (d: Date): string => d.toLocaleTimeString(currentLocale(), { hour: "2-digit", minute: "2-digit" })

/** A price that may be unknown: "Unknown" / "$0.04". */
export const money = (v: number | null | undefined, digits = 6): string => (v == null ? i18n.t("common.unknown") : formatUsd(v, digits))

/** A number with exactly two decimals and digit grouping, e.g. a balance next to a "USD" label: "1,234.50". */
export const formatDecimal2 = (v: number): string =>
  new Intl.NumberFormat(currentLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
