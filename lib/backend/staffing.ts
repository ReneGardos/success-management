import { createAdminClient } from "@/lib/supabase/admin"
import { loadShifts, shiftName, type Shift } from "@/lib/backend/shifts"
import { listStaff } from "@/lib/backend/staff"
import { loadEmployeePay } from "@/lib/backend/payroll"
import { suggestStaff, type StaffShift, type Suggestion } from "@/lib/staffing"
import { addDays, copenhagenToIso, dayKey, mondayOf, todayLocal } from "@/lib/time"

const plain = (s: Shift): StaffShift => ({ id: s.id, start: s.scheduled_start!, end: s.scheduled_end, locationId: s.location_id, lat: s.location?.lat ?? null, lng: s.location?.lng ?? null, employeeIds: s.employeeIds, cancelled: s.status === "cancelled" })
export type ShiftNeed = { id: string; name: string; start: string; end: string | null; missing: number; suggestions: Suggestion[] }

/** Shifts without enough people in the coming days, each with the people who fit best. */
export async function staffingNeeds(orgId: string, days = 14): Promise<ShiftNeed[]> {
  const today = todayLocal()
  const from = mondayOf(today), until = addDays(mondayOf(addDays(today, days)), 8)
  const db = createAdminClient()
  const [{ shifts, error }, { staff }, { data: away }, { data: past }, pay] = await Promise.all([
    loadShifts(orgId, copenhagenToIso(addDays(from, -1), "00:00")!, copenhagenToIso(until, "00:00")!),
    listStaff(orgId),
    db.from("employee_absences").select("employee_id, starts_on, ends_on").eq("org_id", orgId).eq("status", "approved").lte("starts_on", until).gte("ends_on", from),
    db.from("job_assignments").select("employee_id, job:jobs!inner(location_id, status, scheduled_start)").eq("org_id", orgId).eq("job.status", "completed").gte("job.scheduled_start", new Date(Date.now() - 180 * 86400000).toISOString()).limit(1000),
    loadEmployeePay(orgId),
  ])
  if (error) throw new Error(error)
  const history = new Map<string, Map<string, number>>()
  for (const a of past ?? []) {
    const loc = (a.job as unknown as { location_id: string | null } | null)?.location_id
    if (!loc) continue
    const m = history.get(String(a.employee_id)) ?? new Map<string, number>()
    m.set(loc, (m.get(loc) ?? 0) + 1); history.set(String(a.employee_id), m)
  }
  const all = shifts.filter((s) => s.scheduled_start)
  const o = { shifts: all.map(plain), history, absent: (id: string, day: string) => (away ?? []).some((a) => a.employee_id === id && a.starts_on <= day && a.ends_on >= day) }
  const people = staff.map((p) => ({ id: p.id, name: p.name, weekHours: pay.get(p.id)?.weekly_hours ?? null }))
  const last = addDays(today, days), now = new Date().toISOString()
  return all.filter((s) => (s.status === "scheduled" && s.scheduled_start! > now && dayKey(s.scheduled_start!) <= last && s.employeeIds.length < s.max_staff))
    .map((s) => ({ id: s.id, name: shiftName(s), start: s.scheduled_start!, end: s.scheduled_end, missing: Math.max(0, s.max_staff - s.employeeIds.length), suggestions: suggestStaff(plain(s), people, o).slice(0, 5) }))
}
