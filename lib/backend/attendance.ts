import { createAdminClient } from "@/lib/supabase/admin"
import { notifyAdmins, notifyUsers } from "@/lib/backend/notify"
import type { Org } from "@/lib/org"

const MIN = 60000
export const REMIND_AFTER_MIN = 20 // after planned end: nudge the employee
export const ESCALATE_AFTER_MIN = 120 // after planned end: tell the office
export const AUTO_CLOSE_AFTER_H = 14 // after check-in: close at planned end, unapproved

export type OpenEntry = { id: string; employee_id: string; job_id: string | null; check_in_at: string; checkout_reminded_at: string | null; checkout_escalated_at: string | null; plannedEnd: string | null; place: string; overdueMin: number }

/** When a visit was supposed to end: the planned end, else planned duration unknown → 4 h after check-in. */
const expectedEnd = (checkIn: string, scheduledEnd: string | null) => (scheduledEnd && new Date(scheduledEnd).getTime() > new Date(checkIn).getTime() ? new Date(scheduledEnd).getTime() : new Date(checkIn).getTime() + 4 * 60 * MIN)

export async function loadOpenEntries(orgId: string): Promise<OpenEntry[]> {
  const { data } = await createAdminClient().from("time_entries").select("id, employee_id, job_id, check_in_at, checkout_reminded_at, checkout_escalated_at, job:jobs(title, customer_name, scheduled_end, location:locations(name))").eq("org_id", orgId).is("check_out_at", null).order("check_in_at").limit(200)
  return (data ?? []).map((e) => {
    const job = e.job as unknown as { title: string | null; customer_name: string | null; scheduled_end: string | null; location: { name: string } | null } | null
    const end = expectedEnd(String(e.check_in_at), job?.scheduled_end ?? null)
    return { id: String(e.id), employee_id: String(e.employee_id), job_id: (e.job_id as string | null) ?? null, check_in_at: String(e.check_in_at), checkout_reminded_at: e.checkout_reminded_at as string | null, checkout_escalated_at: e.checkout_escalated_at as string | null, plannedEnd: job?.scheduled_end ?? null, place: job?.location?.name ?? job?.title ?? job?.customer_name ?? "en vagt", overdueMin: Math.round((Date.now() - end) / MIN) }
  })
}

/**
 * Forgotten check-outs: remind the employee, then tell the office, and finally close the entry
 * at the planned end (unapproved, so the office looks at it). Safe to run as often as you like.
 */
export async function sweepOpenEntries(org: Pick<Org, "id" | "name">) {
  const db = createAdminClient()
  const open = await loadOpenEntries(org.id)
  let reminded = 0, escalated = 0, closed = 0
  for (const e of open) {
    const sinceIn = (Date.now() - new Date(e.check_in_at).getTime()) / (60 * MIN)
    if (sinceIn >= AUTO_CLOSE_AFTER_H) {
      const end = new Date(expectedEnd(e.check_in_at, e.plannedEnd)).toISOString()
      const { data: done } = await db.from("time_entries").update({ check_out_at: end, auto_closed_at: new Date().toISOString(), approved_at: null, approved_by: null, note: "Automatisk tjekket ud – glemte at tjekke ud" }).eq("org_id", org.id).eq("id", e.id).is("check_out_at", null).select("id")
      if (!done?.length) continue
      closed++
      await notifyUsers(org, [e.employee_id], { kind: "shift", title: "Du blev tjekket ud automatisk", body: `${e.place}: sat til planlagt sluttid. Skriv til kontoret, hvis tiden skal rettes.`, href: "/medarbejder/timer" })
      await notifyAdmins(org, { kind: "shift", title: "Automatisk tjekket ud", body: `${e.place} – medarbejderen glemte at tjekke ud. Tjek tiden før godkendelse.`, href: "/admin/timer" })
      continue
    }
    if (e.overdueMin >= ESCALATE_AFTER_MIN && !e.checkout_escalated_at) {
      const { data: hit } = await db.from("time_entries").update({ checkout_escalated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", e.id).is("check_out_at", null).is("checkout_escalated_at", null).select("id")
      if (hit?.length) {
        escalated++
        const { data: who } = await db.from("profiles").select("full_name").eq("id", e.employee_id).maybeSingle()
        await notifyAdmins(org, { kind: "shift", title: "Ikke tjekket ud", body: `${who?.full_name ?? "En medarbejder"} er stadig tjekket ind på ${e.place} ${Math.floor(e.overdueMin / 60)} t efter planlagt slut.`, href: "/admin/timer" })
      }
    }
    if (e.overdueMin >= REMIND_AFTER_MIN && !e.checkout_reminded_at) {
      const { data: hit } = await db.from("time_entries").update({ checkout_reminded_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", e.id).is("check_out_at", null).is("checkout_reminded_at", null).select("id")
      if (hit?.length) {
        reminded++
        await notifyUsers(org, [e.employee_id], { kind: "shift", title: "Har du glemt at tjekke ud?", body: `Du er stadig tjekket ind på ${e.place}. Tryk for at tjekke ud.`, href: e.job_id ? `/medarbejder/vagt/${e.job_id}` : "/medarbejder" })
      }
    }
  }
  return { reminded, escalated, closed }
}

export const LATE_REMIND_MIN = 10 // after planned start: nudge the people on the shift
export const MISSED_AFTER_MIN = 30 // after planned start: tell the office

/**
 * Shifts that have started without a check-in: first the employees are reminded, then the office is told once,
 * so somebody can react before the customer does. Only looks 6 hours back.
 */
export async function sweepMissedStarts(org: Pick<Org, "id" | "name">) {
  const db = createAdminClient()
  const now = Date.now()
  const { data: jobs } = await db.from("jobs").select("id, title, customer_name, scheduled_start, late_reminded_at, missed_notified_at, location:locations(name), assigned:job_assignments(employee_id)").eq("org_id", org.id).eq("status", "scheduled").is("missed_notified_at", null).gte("scheduled_start", new Date(now - 6 * 60 * MIN).toISOString()).lte("scheduled_start", new Date(now - LATE_REMIND_MIN * MIN).toISOString()).limit(200)
  const list = (jobs ?? []).filter((j) => ((j.assigned as unknown as unknown[] | null) ?? []).length)
  if (!list.length) return { nudged: 0, missed: 0 }
  const { data: entries } = await db.from("time_entries").select("job_id").eq("org_id", org.id).in("job_id", list.map((j) => String(j.id)))
  const started = new Set((entries ?? []).map((e) => String(e.job_id)))
  let nudged = 0, missed = 0
  for (const j of list) {
    if (started.has(String(j.id))) continue
    const people = (j.assigned as unknown as { employee_id: string }[]).map((a) => String(a.employee_id))
    const place = (j.location as unknown as { name: string } | null)?.name ?? j.title ?? j.customer_name ?? "en vagt"
    const at = new Date(String(j.scheduled_start)).toLocaleTimeString("da-DK", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" })
    const lateMin = Math.round((now - new Date(String(j.scheduled_start)).getTime()) / MIN)
    if (!j.late_reminded_at) {
      const { data: hit } = await db.from("jobs").update({ late_reminded_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", j.id).is("late_reminded_at", null).select("id")
      if (hit?.length) {
        nudged++
        await notifyUsers(org, people, { kind: "shift", title: "Husk at tjekke ind", body: `${place} startede kl. ${at}. Er du forsinket, så skriv til kontoret.`, href: `/medarbejder/vagt/${j.id}` })
      }
    }
    if (lateMin >= MISSED_AFTER_MIN) {
      const { data: hit } = await db.from("jobs").update({ missed_notified_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", j.id).is("missed_notified_at", null).select("id")
      if (hit?.length) {
        missed++
        const { data: who } = await db.from("profiles").select("full_name").in("id", people)
        await notifyAdmins(org, { kind: "shift", urgent: true, title: `Ingen er tjekket ind: ${place}`, body: `${(who ?? []).map((w) => w.full_name).filter(Boolean).join(", ") || "Medarbejderen"} skulle starte kl. ${at}.`, href: `/admin/vagtplan?vagt=${j.id}` })
      }
    }
  }
  return { nudged, missed }
}

/** Runs the sweep at most every 5 minutes per organization (called when anyone has the app open). */
export async function sweepIfDue(org: Pick<Org, "id" | "name">) {
  try {
    const db = createAdminClient()
    const cutoff = new Date(Date.now() - 5 * MIN).toISOString()
    const { data: mine } = await db.from("organizations").update({ swept_at: new Date().toISOString() }).eq("id", org.id).or(`swept_at.is.null,swept_at.lt.${cutoff}`).select("id")
    if (mine?.length) { await sweepOpenEntries(org); await sweepMissedStarts(org) }
  } catch (e) {
    console.error("sweep failed", e)
  }
}
