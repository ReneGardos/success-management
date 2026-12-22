"use server"

import { revalidatePath } from "next/cache"
import { requireRoleAction } from "@/lib/auth-guard"
import { getViewAs } from "@/lib/view-as"
import { createAdminClient } from "@/lib/supabase/admin"
import { cleanPosition, jobPlace, placeFix, queuedTime, type Position } from "@/lib/backend/checkin"
import { notifyAdmins, notifyCustomer } from "@/lib/backend/notify"
import { ensureReport } from "@/lib/backend/reports"
import { openSupplyRequest } from "@/lib/backend/supplies"
import { metres } from "@/lib/geo"
import { unanswered, type FinishPayload } from "@/lib/finish"

const uuid = /^[0-9a-f-]{36}$/i

/** One tick, saved while the employee works, so nothing is lost and the office can follow along. */
export async function saveTick(itemId: string, done: boolean, reason: string) {
  const { user, org, ctx } = await requireRoleAction(["employee", "admin"])
  if (!uuid.test(itemId) || (await getViewAs(ctx))) return { ok: false }
  const db = createAdminClient()
  const { data: item } = await db.from("cleaning_report_items").select("id, done, report:cleaning_reports!inner(employee_id, status)").eq("org_id", org.id).eq("id", itemId).maybeSingle()
  if (!item || (item.report as unknown as { employee_id: string }).employee_id !== user.id) return { ok: false }
  const { error } = await db.from("cleaning_report_items").update({ done, note: reason.trim().slice(0, 500) || null, ...(done === item.done ? {} : { done_at: done ? new Date().toISOString() : null }) }).eq("org_id", org.id).eq("id", itemId)
  return { ok: !error }
}

/**
 * Check-out: saves the checklist, sends the report, registers what is missing and closes the time entry in one go.
 * The server decides whether the checklist is answered, so it cannot be skipped by accident.
 */
export async function finishShift(p: FinishPayload, rawPos: Position, at?: string): Promise<{ ok: boolean; message: string; open?: string[] }> {
  const { user, org, ctx } = await requireRoleAction(["employee", "admin"])
  if (await getViewAs(ctx)) return { ok: false, message: "Visning er skrivebeskyttet." }
  if (!uuid.test(p.entryId)) return { ok: false, message: "Registreringen findes ikke." }
  const db = createAdminClient()
  const { data: entry } = await db.from("time_entries").select("id, job_id, employee_id, check_in_at, check_out_at").eq("org_id", org.id).eq("id", p.entryId).maybeSingle()
  if (!entry || entry.employee_id !== user.id) return { ok: false, message: "Registreringen findes ikke." }

  const pos = cleanPosition(rawPos)
  const jobId = entry.job_id ? String(entry.job_id) : null
  const place = jobId ? await jobPlace(org.id, jobId) : null
  const skip = String(p.skipReason ?? "").trim().slice(0, 300)
  const now = new Date().toISOString()
  let reportId: string | null = null
  let doneCount = 0, total = 0, undone = 0
  let firstSubmit = false

  if (jobId) {
    reportId = await ensureReport(org.id, jobId, user.id)
    const [{ data: items }, { data: photos }, { data: report }] = await Promise.all([
      db.from("cleaning_report_items").select("id, done, note, requires_photo").eq("org_id", org.id).eq("report_id", reportId).order("position"),
      db.from("photos").select("item_id").eq("org_id", org.id).eq("report_id", reportId).not("item_id", "is", null),
      db.from("cleaning_reports").select("status").eq("org_id", org.id).eq("id", reportId).maybeSingle(),
    ])
    const sent = new Map((p.items ?? []).map((i) => [String(i.id), i]))
    const withPhoto = new Set((photos ?? []).map((x) => String(x.item_id)))
    const rows = (items ?? []).map((i) => {
      const s = sent.get(String(i.id))
      return { id: String(i.id), was: Boolean(i.done), done: s ? Boolean(s.done) : Boolean(i.done), reason: (s ? String(s.reason ?? "") : String(i.note ?? "")).trim().slice(0, 500), needsPhoto: Boolean(i.requires_photo), hasPhoto: withPhoto.has(String(i.id)) }
    })
    // Offline check-outs were validated on the phone; a photo may still be on its way.
    if (!skip && !at && !entry.check_out_at && place?.checkout_checklist !== false) {
      const open = unanswered(rows)
      if (open.length) return { ok: false, open, message: `${open.length} ${open.length === 1 ? "opgave mangler" : "opgaver mangler"} svar. Kryds af, eller vælg hvorfor den ikke er lavet.` }
    }
    const results = await Promise.all(rows.filter((r) => sent.has(r.id)).map((r) => db.from("cleaning_report_items").update({ done: r.done, note: r.reason || null, ...(r.done === r.was ? {} : { done_at: r.done ? now : null }) }).eq("org_id", org.id).eq("id", r.id)))
    if (results.some((r) => r.error)) return { ok: false, message: "Tjeklisten blev ikke gemt. Prøv igen." }
    total = rows.length
    doneCount = rows.filter((r) => r.done).length
    undone = total - doneCount
    if (!skip) {
      firstSubmit = report?.status !== "submitted"
      const { error } = await db.from("cleaning_reports").update({ time_entry_id: entry.id, note: String(p.reportNote ?? "").trim().slice(0, 4000) || null, status: "submitted", ...(firstSubmit ? { submitted_at: now } : {}), updated_at: now }).eq("org_id", org.id).eq("id", reportId)
      if (error) return { ok: false, message: "Rapporten blev ikke gemt. Prøv igen." }
    }
  }

  let distance: number | null = null
  let outside = false
  const officeNote = String(p.officeNote ?? "").trim().slice(0, 2000)
  if (!entry.check_out_at) {
    const late = queuedTime(at)
    const outAt = late && new Date(late).getTime() > new Date(entry.check_in_at).getTime() ? late : now
    const fix = placeFix(place, pos)
    distance = fix?.distance ?? null
    outside = fix !== null && !fix.inside
    const { data: closed, error } = await db
      .from("time_entries")
      .update({ check_out_at: outAt, ...(late ? { synced_late: true } : {}), check_out_lat: pos?.lat ?? null, check_out_lng: pos?.lng ?? null, check_out_accuracy_m: pos?.accuracy ?? null, check_out_distance_m: distance, check_out_inside: fix?.inside ?? null, km: Math.max(0, Math.min(1000, Number(p.km) || 0)), break_min: Math.max(0, Math.min(240, Math.round(Number(p.breakMin) || 0))), checklist_skipped_reason: skip || null, ...(officeNote ? { note: officeNote } : {}) })
      .eq("org_id", org.id).eq("id", entry.id).is("check_out_at", null).select("id")
    if (error || !closed) return { ok: false, message: "Kunne ikke tjekke ud. Prøv igen." }
  }

  if (jobId) {
    // The visit is done when nobody else is still checked in on it.
    const { count: stillIn } = await db.from("time_entries").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("job_id", jobId).is("check_out_at", null)
    await db.from("jobs").update({ ...(p.workDone && !stillIn ? { status: "completed", completed_at: now } : {}), ...(officeNote ? { employee_note: officeNote } : {}), updated_at: now }).eq("org_id", org.id).eq("id", jobId)
  }

  // Missing supplies
  const wanted = [...new Set((p.missing ?? []).map(String).filter((x) => uuid.test(x)))].slice(0, 50)
  const { data: products } = wanted.length ? await db.from("products").select("id, name").eq("org_id", org.id).in("id", wanted) : { data: [] }
  for (const pr of products ?? []) {
    await openSupplyRequest(org.id, { location_id: place?.id ?? null, job_id: jobId, report_id: reportId, product_id: String(pr.id), employee_id: user.id, message: "Mangler", urgent: true })
    if (place) await db.from("location_products").upsert({ org_id: org.id, location_id: place.id, product_id: pr.id, status: "missing", updated_at: now, updated_by: user.id }, { onConflict: "location_id,product_id" })
  }

  const { data: me } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle()
  const who = me?.full_name ?? "En medarbejder"
  const extras = [products?.length ? `mangler ${products.map((x) => x.name).join(", ")}` : "", outside ? `tjekket ud ${metres(distance!)} fra stedet` : "", officeNote ? `“${officeNote.slice(0, 120)}”` : ""].filter(Boolean)
  if (skip) await notifyAdmins(org, { kind: "report", title: `Tjekket ud uden tjekliste · ${place?.name ?? "vagt"}`, body: [`${who}: ${skip}`, ...extras].join(" · "), href: "/admin/timer" }, user.id)
  else if (reportId && (firstSubmit || extras.length || undone)) {
    await notifyAdmins(org, { kind: "report", title: `${place?.name ?? "Vagt"}: ${doneCount}/${total} opgaver udført`, body: [who, ...(undone ? [`${undone} ikke udført`] : []), ...extras].join(" · "), href: `/admin/rapporter/${reportId}` }, user.id)
    if (firstSubmit && place?.customer_id) {
      const { data: r } = await db.from("cleaning_reports").select("customer_visible").eq("org_id", org.id).eq("id", reportId).maybeSingle()
      if (r?.customer_visible) await notifyCustomer(org, place.customer_id, { kind: "report", title: "Rengøringen er udført", body: `Se rapporten for ${place.name}.`, href: "/kunde/rapporter" })
    }
  }
  revalidatePath("/medarbejder", "layout")
  revalidatePath("/admin", "layout")
  return { ok: true, message: "Tjekket ud. Tak for i dag!" }
}
