import { wasInside } from "@/lib/geo"

/** Pure calculations behind "Nøgletal": no database access, so the numbers are easy to check. */
export type JobRow = { id: string; status: string; title: string | null; customer_name: string | null; scheduled_start: string; scheduled_end: string | null; max_staff: number | null; location_id: string | null; location: { name: string; radius_m: number } | null; assigned: { employee_id: string }[] | null }
export type EntryRow = { id: string; job_id: string | null; employee_id: string; check_in_at: string; check_out_at: string | null; break_min: number | null; method: string | null; check_in_distance_m: number | null; check_in_accuracy_m: number | null; check_in_inside?: boolean | null; check_in_reason: string | null; check_out_distance_m: number | null; check_out_accuracy_m: number | null; checklist_skipped_reason: string | null; auto_closed_at: string | null }
export type ReportRow = { id: string; job_id: string | null; location_id: string | null; employee_id: string | null; status: string; customer_rating: number | null }
export type ItemRow = { report_id: string; label: string; done: boolean; note: string | null }

export const ON_TIME_MIN = 5
const H = 3600000

export type Visit = {
  id: string; start: string; end: string | null; locationId: string | null; place: string; employees: string[]
  state: "done" | "running" | "missed"
  checkIn: string | null; checkOut: string | null; delayMin: number | null
  plannedH: number; actualH: number
  gps: "ok" | "far" | "none" | null
  distanceM: number | null; reason: string | null; skipped: string | null; autoClosed: boolean
  tasksDone: number; tasks: number; report: boolean; rating: number | null
}

/** One line per visit that should have started, newest first. */
export function buildVisits(jobs: JobRow[], entries: EntryRow[], reports: ReportRow[], items: ItemRow[], now = Date.now()): Visit[] {
  const byJob = new Map<string, EntryRow[]>()
  for (const e of entries) if (e.job_id) byJob.set(e.job_id, [...(byJob.get(e.job_id) ?? []), e])
  const score = new Map<string, [number, number]>()
  for (const i of items) { const s = score.get(i.report_id) ?? [0, 0]; s[1]++; if (i.done) s[0]++; score.set(i.report_id, s) }
  const repByJob = new Map<string, ReportRow[]>()
  for (const r of reports) if (r.job_id && r.status === "submitted") repByJob.set(r.job_id, [...(repByJob.get(r.job_id) ?? []), r])
  const out: Visit[] = []
  for (const j of jobs) {
    if (j.status === "cancelled") continue
    const es = [...(byJob.get(j.id) ?? [])].sort((a, b) => a.check_in_at.localeCompare(b.check_in_at))
    const start = new Date(j.scheduled_start).getTime()
    const end = j.scheduled_end ? new Date(j.scheduled_end).getTime() : null
    // Marked as done by the office without any check-in: there is nothing to measure.
    if (!es.length && j.status === "completed") continue
    // Not started and not over yet: too early to judge.
    if (!es.length && (end ?? start + H) > now) continue
    const first = es[0]
    const open = es.some((e) => !e.check_out_at)
    const people = (j.assigned ?? []).map((a) => a.employee_id)
    const planned = end && end > start ? ((end - start) / H) * Math.max(1, people.length || Number(j.max_staff ?? 1)) : 0
    const actual = es.reduce((t, e) => t + (e.check_out_at ? Math.max(0, (new Date(e.check_out_at).getTime() - new Date(e.check_in_at).getTime()) / H - Number(e.break_min ?? 0) / 60) : 0), 0)
    const reps = repByJob.get(j.id) ?? []
    const rated = reps.map((r) => r.customer_rating).filter((r): r is number => r !== null && r !== undefined).map(Number)
    const tasks = reps.map((r) => score.get(r.id) ?? [0, 0]).reduce((a, s) => [a[0] + s[0], a[1] + s[1]], [0, 0])
    const at = first ? wasInside(first.check_in_inside, first.check_in_distance_m, j.location?.radius_m, first.check_in_accuracy_m) : null
    out.push({
      id: j.id, start: j.scheduled_start, end: j.scheduled_end, locationId: j.location_id, place: j.location?.name ?? j.title ?? j.customer_name ?? "Vagt",
      employees: es.length ? [...new Set(es.map((e) => e.employee_id))] : people,
      state: !es.length ? "missed" : open ? "running" : "done",
      checkIn: first?.check_in_at ?? null,
      checkOut: open ? null : es.map((e) => e.check_out_at!).sort().at(-1) ?? null,
      delayMin: first ? Math.round((new Date(first.check_in_at).getTime() - start) / 60000) : null,
      plannedH: planned, actualH: actual,
      gps: !first ? null : at !== null ? (at ? "ok" : "far") : first.method === "qr" ? "ok" : "none",
      distanceM: first?.check_in_distance_m ?? null,
      reason: es.map((e) => e.check_in_reason).filter(Boolean).join("; ") || null,
      skipped: es.map((e) => e.checklist_skipped_reason).filter(Boolean).join("; ") || null,
      autoClosed: es.some((e) => e.auto_closed_at),
      tasksDone: tasks[0], tasks: tasks[1], report: reps.length > 0,
      rating: rated.length ? rated.reduce((a, b) => a + b, 0) / rated.length : null,
    })
  }
  return out.sort((a, b) => b.start.localeCompare(a.start))
}

export type Summary = { visits: number; missed: number; attended: number; onTime: number | null; avgDelay: number | null; plannedH: number; actualH: number; variance: number | null; gpsOk: number | null; tasks: number | null; reports: number | null; rating: number | null; rated: number; skipped: number; autoClosed: number }
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null)

export function summarize(v: Visit[]): Summary {
  const came = v.filter((x) => x.state !== "missed")
  const done = v.filter((x) => x.state === "done")
  // Auto-closed entries have a guessed end time and say nothing about the hours really worked.
  const timed = done.filter((x) => !x.autoClosed && x.plannedH > 0)
  const plannedH = timed.reduce((t, x) => t + x.plannedH, 0), actualH = timed.reduce((t, x) => t + x.actualH, 0)
  const rated = v.filter((x) => x.rating !== null)
  const late = came.map((x) => Math.max(0, x.delayMin ?? 0))
  return {
    visits: v.length, missed: v.length - came.length, attended: came.length,
    onTime: pct(late.filter((d) => d <= ON_TIME_MIN).length, came.length),
    avgDelay: came.length ? Math.round(late.reduce((a, b) => a + b, 0) / came.length) : null,
    plannedH, actualH, variance: plannedH ? Math.round(((actualH - plannedH) / plannedH) * 100) : null,
    gpsOk: pct(came.filter((x) => x.gps === "ok").length, came.length),
    tasks: pct(v.reduce((t, x) => t + x.tasksDone, 0), v.reduce((t, x) => t + x.tasks, 0)),
    reports: pct(done.filter((x) => x.report).length, done.length),
    rating: rated.length ? rated.reduce((t, x) => t + x.rating!, 0) / rated.length : null, rated: rated.length,
    skipped: v.filter((x) => x.skipped).length, autoClosed: v.filter((x) => x.autoClosed).length,
  }
}

export function groupVisits(v: Visit[], keysOf: (x: Visit) => string[]) {
  const m = new Map<string, Visit[]>()
  for (const x of v) for (const k of keysOf(x)) m.set(k, [...(m.get(k) ?? []), x])
  return m
}

/** The tasks most often not done, with the most common explanation. */
export function skippedTasks(items: ItemRow[]) {
  const m = new Map<string, { label: string; missed: number; total: number; why: Map<string, number> }>()
  for (const i of items) {
    const key = i.label.trim().toLowerCase()
    const s = m.get(key) ?? { label: i.label.trim(), missed: 0, total: 0, why: new Map<string, number>() }
    s.total++
    if (!i.done) { s.missed++; const w = i.note?.trim() || "Uden årsag"; s.why.set(w, (s.why.get(w) ?? 0) + 1) }
    m.set(key, s)
  }
  return [...m.values()].filter((s) => s.missed).sort((a, b) => b.missed - a.missed).map((s) => ({ label: s.label, missed: s.missed, total: s.total, why: [...s.why].sort((a, b) => b[1] - a[1])[0][0] }))
}

/** Tasks left undone at least `min` times at the same location. */
export function repeats(rows: { label: string; locationId: string | null; place: string }[], min = 3) {
  const m = new Map<string, { label: string; locationId: string; place: string; count: number }>()
  for (const r of rows) {
    if (!r.locationId) continue
    const k = `${r.locationId}|${r.label.trim().toLowerCase()}`
    const x = m.get(k) ?? { label: r.label.trim(), locationId: r.locationId, place: r.place, count: 0 }
    x.count++; m.set(k, x)
  }
  return [...m.values()].filter((x) => x.count >= min).sort((a, b) => b.count - a.count)
}
