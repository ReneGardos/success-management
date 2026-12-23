/** Today's shifts as a timeline: one row per person. Pure functions. */
export type DayShift = { id: string; place: string; start: string; end: string | null; status: string; maxStaff: number; employeeIds: string[]; onWay?: boolean }
export type DayEntry = { job_id: string | null; employee_id: string; check_in_at: string; check_out_at: string | null }
export type Kind = "in" | "done" | "plan" | "late" | "open"
export type Block = { id: string; place: string; time: string; state: string; kind: Kind; left: number; width: number; lane: number }
export type Row = { key: string; name: string; open: boolean; lanes: number; blocks: Block[] }
export type DayBoard = { ticks: { label: string; left: number }[]; rows: Row[]; now: { label: string; left: number } | null; total: number; checkedIn: number; missing: number }

const tz = "Europe/Copenhagen"
const clock = (iso: string) => new Date(iso).toLocaleTimeString("sv-SE", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).replace(":", ".")
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: tz })
/** Late from here on. The same margin as the automatic reminder. */
export const LATE_MIN = 10

/** One person on one shift. */
export function stateOf(s: DayShift, e: DayEntry | undefined, now: number): { kind: Kind; state: string } {
  if (e && !e.check_out_at) return { kind: "in", state: "Tjekket ind" }
  if (e?.check_out_at) return { kind: "done", state: `Færdig ${clock(e.check_out_at)}` }
  if (s.status === "completed") return { kind: "done", state: "Udført" }
  if (now > new Date(s.start).getTime() + LATE_MIN * 60000) return { kind: "late", state: "Ikke mødt" }
  return { kind: "plan", state: s.onWay ? "På vej" : "Planlagt" }
}

export function buildDay(shifts: DayShift[], entries: DayEntry[], names: Map<string, string>, today: string, now = Date.now()): DayBoard {
  const live = shifts.filter((s) => s.status !== "cancelled").sort((a, b) => a.start.localeCompare(b.start))
  const hour = (iso: string) => { const d = dayOf(iso); if (d !== today) return d > today ? 24 : 0; const [h, m] = clock(iso).split(".").map(Number); return h + m / 60 }
  const span = (s: DayShift): [number, number] => { const a = hour(s.start), b = s.end ? hour(s.end) : a + 1; return [a, Math.min(24, Math.max(b, a + 0.5))] }
  const from = Math.floor(Math.min(6, ...live.map((s) => span(s)[0]))), last = Math.ceil(Math.max(18, ...live.map((s) => span(s)[1])))
  const len = last - from, step = len <= 14 ? 2 : 3
  const pct = (h: number) => Math.round(((h - from) / len) * 10000) / 100
  const newest = [...entries].sort((a, b) => b.check_in_at.localeCompare(a.check_in_at))
  const rows = new Map<string, { name: string; open: boolean; list: { s: DayShift; kind: Kind; state: string }[] }>()
  const add = (key: string, name: string, open: boolean, x: { s: DayShift; kind: Kind; state: string }) => { const r = rows.get(key) ?? { name, open, list: [] }; r.list.push(x); rows.set(key, r) }
  let checkedIn = 0, missing = 0
  for (const s of live) {
    const states = s.employeeIds.map((id) => ({ id, ...stateOf(s, newest.find((e) => e.job_id === s.id && e.employee_id === id), now) }))
    if (states.some((x) => x.kind === "in")) checkedIn++
    for (const x of states) add(x.id, names.get(x.id) ?? "Ukendt", false, { s, kind: x.kind, state: x.state })
    const need = s.maxStaff - s.employeeIds.length
    if (need > 0 && s.status !== "completed" && now < new Date(s.end ?? s.start).getTime() + (s.end ? 0 : 3600000)) { missing++; add("open", "Mangler folk", true, { s, kind: "open", state: `Mangler ${need}` }) }
  }
  const out = [...rows].map(([key, r]): Row => {
    const ends: number[] = []
    const blocks = r.list.map(({ s, kind, state }): Block => {
      const [a, b] = span(s)
      let lane = ends.findIndex((e) => e <= a)
      if (lane < 0) lane = ends.length
      ends[lane] = b
      return { id: s.id, place: s.place, time: `${clock(s.start)}${s.end ? `–${clock(s.end)}` : ""}`, state, kind, left: pct(a), width: Math.round(((b - a) / len) * 10000) / 100, lane }
    })
    return { key, name: r.name, open: r.open, lanes: Math.max(1, ends.length), blocks }
  }).sort((a, b) => Number(a.open) - Number(b.open))
  const h = hour(new Date(now).toISOString())
  return {
    ticks: Array.from({ length: Math.ceil(len / step) }, (_, i) => ({ label: String(from + i * step).padStart(2, "0"), left: pct(from + i * step) })),
    rows: out, now: h >= from && h <= last ? { label: clock(new Date(now).toISOString()), left: pct(h) } : null, total: live.length, checkedIn, missing,
  }
}

/** The same day as a list for phones: one line per shift, the most important state first. */
export function dayList(board: DayBoard) {
  const order: Kind[] = ["open", "late", "in", "plan", "done"]
  const m = new Map<string, { id: string; time: string; place: string; people: string[]; kind: Kind; state: string }>()
  for (const r of board.rows) for (const b of r.blocks) {
    const x = m.get(b.id) ?? { id: b.id, time: b.time, place: b.place, people: [], kind: b.kind, state: b.state }
    if (!r.open) x.people.push(r.name)
    if (order.indexOf(b.kind) < order.indexOf(x.kind)) { x.kind = b.kind; x.state = b.state }
    m.set(b.id, x)
  }
  return [...m.values()].sort((a, b) => a.time.localeCompare(b.time))
}
const WORDS = ["", "Én ting", "To ting", "Tre ting", "Fire ting", "Fem ting", "Seks ting"]
export const urgentText = (n: number) => (n ? `${WORDS[n] ?? `${n} ting`} haster.` : "Intet haster.")
