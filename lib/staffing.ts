import { distanceMeters, metres } from "@/lib/geo"
import { dayKey, mondayOf } from "@/lib/time"

/** Suggests who can take a shift. Pure functions: the office always decides. */
export type StaffShift = { id: string; start: string; end: string | null; locationId: string | null; lat: number | null; lng: number | null; employeeIds: string[]; cancelled?: boolean }
export type Candidate = { id: string; name: string; weekHours: number | null }
export type Suggestion = { id: string; name: string; score: number; reasons: string[]; warnings: string[] }

const H = 3600000
/** Working environment rules ask for 11 hours of rest in a row within 24 hours. */
export const REST_HOURS = 11
const endOf = (s: Pick<StaffShift, "start" | "end">) => (s.end ? new Date(s.end).getTime() : new Date(s.start).getTime() + 2 * H)

export function suggestStaff(shift: StaffShift, staff: Candidate[], o: { shifts: StaffShift[]; absent: (id: string, day: string) => boolean; /** employee → location → earlier completed shifts */ history: Map<string, Map<string, number>> }): Suggestion[] {
  const from = new Date(shift.start).getTime(), to = endOf(shift), day = dayKey(shift.start), week = mondayOf(day)
  const out: Suggestion[] = []
  for (const p of staff) {
    if (shift.employeeIds.includes(p.id) || o.absent(p.id, day)) continue
    const mine = o.shifts.filter((s) => s.id !== shift.id && !s.cancelled && s.employeeIds.includes(p.id))
    if (mine.some((s) => new Date(s.start).getTime() < to && endOf(s) > from)) continue
    const reasons: string[] = [], warnings: string[] = []
    let score = 0

    const been = shift.locationId ? o.history.get(p.id)?.get(shift.locationId) ?? 0 : 0
    if (been) { score += 30 + Math.min(20, been * 2); reasons.push(`har været på stedet ${been} gang${been === 1 ? "" : "e"}`) }

    // The nearest other shift that day decides how far there is to travel.
    const sameDay = mine.filter((s) => dayKey(s.start) === day).map((s) => ({ s, gap: Math.min(Math.abs(new Date(s.start).getTime() - to), Math.abs(from - endOf(s))) })).sort((a, b) => a.gap - b.gap)[0]
    if (sameDay && shift.lat !== null && shift.lng !== null && sameDay.s.lat !== null && sameDay.s.lng !== null) {
      const m = distanceMeters(shift.lat, shift.lng, sameDay.s.lat, sameDay.s.lng)
      if (m <= 10000) { score += 20 - m / 500; reasons.push(m < 100 ? "har en vagt samme sted den dag" : `er ${metres(m)} derfra den dag`) }
      // 40 km/h in a straight line is already optimistic.
      if (sameDay.gap < (m / 40000) * H) { score -= 40; warnings.push(`kort tid til at køre ${metres(m)}`) }
    }

    const planned = mine.filter((s) => mondayOf(dayKey(s.start)) === week).reduce((t, s) => t + (endOf(s) - new Date(s.start).getTime()) / H, 0)
    const after = planned + (to - from) / H, limit = p.weekHours && p.weekHours > 0 ? p.weekHours : 37
    if (after > limit) { score -= 30; warnings.push(`kommer på ${Math.round(after * 10) / 10} t i ugen (aftalt ${limit})`.replace(".", ",")) }
    else { score += Math.min(20, limit - after) / 2; reasons.push(`${Math.round(planned * 10) / 10} t planlagt i ugen`.replace(".", ",")) }

    const rest = mine.filter((s) => dayKey(s.start) !== day).map((s) => { const a = new Date(s.start).getTime(), b = endOf(s); return b <= from ? from - b : a - to }).filter((g) => g >= 0)
    if (rest.some((g) => g < REST_HOURS * H)) { score -= 60; warnings.push(`under ${REST_HOURS} timers hvile`) }
    out.push({ id: p.id, name: p.name, score: Math.round(score), reasons, warnings })
  }
  return out.sort((a, b) => a.warnings.length - b.warnings.length || b.score - a.score || a.name.localeCompare(b.name, "da"))
}
