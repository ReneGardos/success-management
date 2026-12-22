import { createAdminClient } from "@/lib/supabase/admin"
import { buildVisits, type EntryRow, type ItemRow, type JobRow, type ReportRow } from "@/lib/insights"

/** The database returns at most 1000 rows per request, so long periods are read page by page. */
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const size = 1000
  const out: T[] = []
  for (let i = 0; i < 40; i++) {
    const { data, error } = await page(i * size, (i + 1) * size - 1)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
    if ((data ?? []).length < size) break
  }
  return out
}

/** Everything measured on visits planned between two times (never later than now). */
export async function loadInsights(orgId: string, fromIso: string, toIso = new Date().toISOString()) {
  const db = createAdminClient()
  const [jobs, entries, reports, items] = await Promise.all([
    all<JobRow>((a, b) => db.from("jobs").select("id, status, title, customer_name, scheduled_start, scheduled_end, max_staff, location_id, location:locations(name, radius_m), assigned:job_assignments(employee_id)").eq("org_id", orgId).neq("status", "cancelled").gte("scheduled_start", fromIso).lt("scheduled_start", toIso).order("scheduled_start").order("id").range(a, b)),
    all<EntryRow>((a, b) => db.from("time_entries").select("id, job_id, employee_id, check_in_at, check_out_at, break_min, method, check_in_distance_m, check_in_accuracy_m, check_in_inside, check_in_reason, check_out_distance_m, check_out_accuracy_m, checklist_skipped_reason, auto_closed_at, job:jobs!inner(scheduled_start)").eq("org_id", orgId).gte("job.scheduled_start", fromIso).lt("job.scheduled_start", toIso).order("id").range(a, b)),
    all<ReportRow>((a, b) => db.from("cleaning_reports").select("id, job_id, location_id, employee_id, status, customer_rating, job:jobs!inner(scheduled_start)").eq("org_id", orgId).eq("status", "submitted").gte("job.scheduled_start", fromIso).lt("job.scheduled_start", toIso).order("id").range(a, b)),
    all<ItemRow>((a, b) => db.from("cleaning_report_items").select("id, report_id, label, done, note, report:cleaning_reports!inner(status, job:jobs!inner(scheduled_start))").eq("org_id", orgId).eq("report.status", "submitted").gte("report.job.scheduled_start", fromIso).lt("report.job.scheduled_start", toIso).order("id").range(a, b)),
  ])
  return { visits: buildVisits(jobs, entries, reports, items), items }
}
