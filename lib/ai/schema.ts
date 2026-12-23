/** Pure checks on what the model asks for. Nothing from the model is trusted: wrong or missing values are rejected here. */
export type Area = "admin" | "employee" | "customer"
export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T12:00:00Z`).getTime()) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v
export const isClock = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
export const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "")

export function parseArgs(raw: string): Record<string, unknown> {
  try { const v = JSON.parse(raw || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : {} } catch { return {} }
}

/** A date range that is always valid and never longer than `maxDays` days. */
export function range(from: unknown, to: unknown, today: string, defDays: number, maxDays: number) {
  const add = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
  const start = isDay(from) ? from : today
  let end = isDay(to) ? to : add(start, defDays)
  if (end < start) end = start
  if (end > add(start, maxDays)) end = add(start, maxDays)
  return { start, end, endExclusive: add(end, 1) }
}

/** Keeps only what the browser may send as earlier conversation: short plain text turns that end with the user's question. */
export function cleanHistory(raw: unknown, maxTurns = 16): { role: "user" | "assistant"; content: string }[] {
  if (!Array.isArray(raw)) return []
  const out = raw
    .filter((m): m is { role: "user" | "assistant"; content: string } => Boolean(m) && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim().length > 0)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 3000) }))
    .slice(-maxTurns)
  while (out.length && out[0].role !== "user") out.shift()
  return out.length && out[out.length - 1].role === "user" ? out : []
}

/** Actions each area may propose. The same list is checked again when the person approves. */
export const ACTIONS: Record<Area, readonly string[]> = {
  admin: ["create_shifts", "set_staff", "send_message", "decide_absence", "add_checklist", "update_location", "link_customer", "create_location", "draft_invoice"],
  employee: ["message_office", "request_absence", "request_supply", "claim_shift"],
  customer: ["message_office", "visit_note"],
}
export const mayDo = (area: Area, kind: string) => ACTIONS[area].includes(kind)
