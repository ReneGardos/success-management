"use server"

import { revalidatePath } from "next/cache"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { addDays, copenhagenToIso } from "@/lib/time"

/** Admin closes or corrects a time entry (e.g. employee forgot to check out). */
export async function correctEntry(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = String(formData.get("id") ?? "")
  const date = String(formData.get("date") ?? "")
  const checkIn = String(formData.get("check_in") ?? "")
  const checkOut = String(formData.get("check_out") ?? "")
  if (!id || !date || !checkIn) return
  const inIso = copenhagenToIso(date, checkIn)
  // A night shift ends the day after it started.
  const outIso = checkOut ? copenhagenToIso(checkOut < checkIn ? addDays(date, 1) : date, checkOut) : null
  const note = String(formData.get("note") ?? "").trim()
  const km = Math.max(0, Number(String(formData.get("km") ?? "0").replace(",", ".")) || 0)
  const breakMin = Math.max(0, Math.min(240, Math.round(Number(formData.get("break_min") ?? 0)) || 0))
  const { user } = await requireRoleAction(["admin"])
  const approve = formData.get("approve") === "on"
  await createAdminClient()
    .from("time_entries")
    .update({ check_in_at: inIso, check_out_at: outIso, km, break_min: breakMin, ...(note ? { note } : {}), ...(approve ? { approved_at: new Date().toISOString(), approved_by: user.id } : { approved_at: null, approved_by: null }) })
    .eq("org_id", org.id)
    .eq("id", id)
  revalidatePath("/admin/timer")
  revalidatePath("/admin/loen")
}

/** Approve all finished entries in a period (optionally for one employee). */
export async function approveEntries(formData: FormData) {
  const { org, user } = await requireRoleAction(["admin"])
  const from = String(formData.get("from") ?? ""), to = String(formData.get("to") ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return
  let q = createAdminClient().from("time_entries").update({ approved_at: new Date().toISOString(), approved_by: user.id }).eq("org_id", org.id).is("approved_at", null).not("check_out_at", "is", null).gte("check_in_at", copenhagenToIso(from, "00:00")!).lt("check_in_at", copenhagenToIso(to, "00:00")!)
  const emp = String(formData.get("employee") ?? "")
  if (/^[0-9a-f-]{36}$/i.test(emp)) q = q.eq("employee_id", emp)
  await q
  revalidatePath("/admin/timer")
  revalidatePath("/admin/loen")
}

/** One tap: close an open entry at the planned end of the shift (or now). Left unapproved so it gets a look. */
export async function closeEntry(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = String(formData.get("id") ?? "")
  if (!/^[0-9a-f-]{36}$/i.test(id)) return
  const db = createAdminClient()
  const { data: e } = await db.from("time_entries").select("id, employee_id, check_in_at, check_out_at, job:jobs(scheduled_end)").eq("org_id", org.id).eq("id", id).maybeSingle()
  if (!e || e.check_out_at) return
  const planned = (e.job as unknown as { scheduled_end: string | null } | null)?.scheduled_end ?? null
  const usePlanned = String(formData.get("at") ?? "") === "planned" && planned && new Date(planned).getTime() > new Date(e.check_in_at).getTime() && new Date(planned).getTime() <= Date.now()
  const out = usePlanned ? planned! : new Date().toISOString()
  await db.from("time_entries").update({ check_out_at: out, note: "Tjekket ud af kontoret" }).eq("org_id", org.id).eq("id", id).is("check_out_at", null)
  const { notifyUsers } = await import("@/lib/backend/notify")
  await notifyUsers(org, [String(e.employee_id)], { kind: "shift", title: "Kontoret har tjekket dig ud", body: `Sluttid sat til kl. ${new Date(out).toLocaleTimeString("da-DK", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" })}. Skriv, hvis det ikke passer.`, href: "/medarbejder/timer" })
  revalidatePath("/admin", "layout")
  revalidatePath("/medarbejder")
}
