/** Which completed visits are ready to be invoiced, and what the lines look like. Pure functions. */
export type BillUnit = "visit" | "hour"
export type BillEntry = { check_in_at: string; check_out_at: string | null; break_min: number | null; approved_at: string | null }
export type BillVisit = { id: string; start: string; locationId: string; place: string; customerId: string; unit: BillUnit; price: number; from: string | null; entries: BillEntry[] }
export type BillLine = { description: string; quantity: number; unit: string; unit_price: number; position: number }

const round = (n: number) => Math.round(n * 100) / 100
const day = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" })

/** Worked hours on a visit, all employees together. Checking in early does not cost the customer anything. */
export function billedHours(v: Pick<BillVisit, "start" | "entries">) {
  const planned = new Date(v.start).getTime()
  return round(v.entries.reduce((t, e) => {
    if (!e.check_out_at) return t
    const from = Math.max(planned, new Date(e.check_in_at).getTime())
    return t + Math.max(0, (new Date(e.check_out_at).getTime() - from) / 3600000 - Number(e.break_min ?? 0) / 60)
  }, 0))
}

/** Null when the visit can be invoiced, otherwise why not. */
export function notReady(v: BillVisit): "before" | "no-hours" | "unapproved" | null {
  if (v.from && day(v.start) < v.from) return "before"
  if (v.unit === "visit") return null
  if (v.entries.some((e) => !e.check_out_at || !e.approved_at)) return "unapproved"
  return billedHours(v) > 0 ? null : "no-hours"
}

/** One line per location and price. The dates are written out, so the customer can check them. */
export function billLines(visits: BillVisit[]): BillLine[] {
  const groups = new Map<string, BillVisit[]>()
  for (const v of [...visits].sort((a, b) => a.start.localeCompare(b.start))) { const k = `${v.locationId}|${v.unit}|${v.price}`; groups.set(k, [...(groups.get(k) ?? []), v]) }
  return [...groups.values()].map((g, position) => ({
    description: `Rengøring, ${g[0].place} (${dateList(g.map((v) => v.start))})`,
    quantity: g[0].unit === "visit" ? g.length : round(g.reduce((t, v) => t + billedHours(v), 0)),
    unit: g[0].unit === "visit" ? "besøg" : "timer", unit_price: g[0].price, position,
  }))
}

/** "3., 10. og 17. dec." Many dates are shortened to the period. */
export function dateList(isos: string[]) {
  const days = [...new Set(isos.map(day))].sort()
  const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("da-DK", { day: "numeric", month: "short", timeZone: "UTC" })
  if (days.length > 8) return `${short(days[0])} – ${short(days.at(-1)!)}`
  const parts = days.map((d, i) => (days[i + 1]?.slice(0, 7) === d.slice(0, 7) ? `${Number(d.slice(8))}.` : short(d)))
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} og ${parts.at(-1)}` : parts[0] ?? ""
}

export type BillGroup = { customerId: string; visits: BillVisit[]; subtotal: number; waiting: number }
export function groupBillable(all: BillVisit[]): BillGroup[] {
  const by = new Map<string, BillGroup>()
  for (const v of all) {
    const why = notReady(v)
    if (why === "before") continue
    const g = by.get(v.customerId) ?? { customerId: v.customerId, visits: [], subtotal: 0, waiting: 0 }
    if (why) g.waiting++; else g.visits.push(v)
    by.set(v.customerId, g)
  }
  for (const g of by.values()) g.subtotal = round(billLines(g.visits).reduce((t, l) => t + l.quantity * l.unit_price, 0))
  return [...by.values()].sort((a, b) => b.subtotal - a.subtotal)
}

/** The lines of a credit note: every price turned around, so a discount on the invoice is taken back too. */
export const creditLines = <T extends { unit_price: number }>(lines: T[]): T[] => lines.map((l) => ({ ...l, unit_price: Number(l.unit_price) ? -Number(l.unit_price) : 0 }))

/** Whether sent credit notes cover the whole invoice. Only then may its visits be invoiced again. */
export const fullyCredited = (total: number, sentNotes: number[]) => total > 0 && Math.round((total + sentNotes.reduce((a, b) => a + Number(b), 0)) * 100) <= 0
