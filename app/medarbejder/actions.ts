"use server"

import { notifyAdmins, notifyCustomer, notifyUsers } from "@/lib/backend/notify"
import { revalidatePath } from "next/cache"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { distanceMeters, geocodeAddress } from "@/lib/geo"

type Position = { lat: number; lng: number; accuracy: number } | null

function refresh() {
  revalidatePath("/medarbejder")
  revalidatePath("/admin", "layout")
}

async function assertAssigned(orgId: string, jobId: string, userId: string) {
  // Everyone, admins included, checks in on shifts they are assigned to, in the active organization.
  const { data } = await createAdminClient().from("job_assignments").select("job_id").eq("org_id", orgId).eq("job_id", jobId).eq("employee_id", userId).maybeSingle()
  if (!data) throw new Error("Vagten er ikke din")
}

type Place = { id: string; name: string; address: string; lat: number | null; lng: number | null; radius_m: number; require_gps: boolean }

/** A registration made offline arrives later with its own time: accepted up to 18 h back, never in the future. */
function queuedTime(at?: string) {
  if (!at) return null
  const t = new Date(at).getTime()
  if (!Number.isFinite(t)) return null
  const now = Date.now()
  if (t > now + 60000 || t < now - 18 * 3600000) return null
  return now - t > 3 * 60000 ? new Date(Math.min(t, now)).toISOString() : null
}

/** The shift's location. A missing position is looked up from the address once and saved. */
async function jobPlace(orgId: string, jobId: string): Promise<Place | null> {
  const db = createAdminClient()
  const { data } = await db.from("jobs").select("location:locations(id, name, address, lat, lng, radius_m, require_gps)").eq("org_id", orgId).eq("id", jobId).maybeSingle()
  const loc = (data?.location as unknown as Place | null) ?? null
  if (!loc) return null
  if ((loc.lat === null || loc.lng === null) && loc.address) {
    const c = await geocodeAddress(loc.address)
    if (c) {
      await db.from("locations").update({ lat: c.lat, lng: c.lng, updated_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", loc.id)
      loc.lat = c.lat
      loc.lng = c.lng
    }
  }
  return loc
}

async function distanceToJob(orgId: string, jobId: string, pos: Position) {
  if (!pos) return null
  const loc = await jobPlace(orgId, jobId)
  if (!loc || loc.lat === null || loc.lng === null) return null
  return distanceMeters(pos.lat, pos.lng, loc.lat, loc.lng)
}

const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${m} m`)

/** Take an open shift. */
export async function claimShift(jobId: string) {
  const { user, org } = await requireRoleAction(["employee", "admin"])
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").select("id, is_open, max_staff, status, scheduled_start").eq("org_id", org.id).eq("id", jobId).maybeSingle()
  if (!job || !job.is_open || job.status === "cancelled") return { ok: false, message: "Vagten er ikke ledig længere." }
  const { data: current } = await db.from("job_assignments").select("employee_id").eq("org_id", org.id).eq("job_id", jobId)
  if ((current ?? []).some((a) => a.employee_id === user.id)) return { ok: true, message: "Du er allerede på vagten." }
  if ((current ?? []).length >= (job.max_staff ?? 1)) {
    await db.from("jobs").update({ is_open: false }).eq("org_id", org.id).eq("id", jobId)
    return { ok: false, message: "Vagten blev lige taget af en anden." }
  }
  const { error } = await db.from("job_assignments").insert({ org_id: org.id, job_id: jobId, employee_id: user.id })
  if (error) return { ok: false, message: "Kunne ikke tage vagten. Prøv igen." }
  if ((current ?? []).length + 1 >= (job.max_staff ?? 1)) await db.from("jobs").update({ is_open: false }).eq("org_id", org.id).eq("id", jobId)
  const { data: me } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle()
  await notifyAdmins(org, { kind: "shift", title: "Ledig vagt taget", body: `${me?.full_name ?? "En medarbejder"} tog vagten ${job.scheduled_start ? new Date(job.scheduled_start).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short" }) : ""}.`, href: `/admin/vagtplan?vagt=${jobId}` }, user.id)
  refresh()
  return { ok: true, message: "Vagten er din." }
}

export async function checkIn(jobId: string, pos: Position, at?: string) {
  const { user, org } = await requireRoleAction(["employee", "admin"])
  try {
    await assertAssigned(org.id, jobId, user.id)
  } catch {
    return { ok: false, message: "Vagten er ikke din." }
  }
  const db = createAdminClient()
  const { data: openEntry } = await db.from("time_entries").select("id").eq("org_id", org.id).eq("employee_id", user.id).is("check_out_at", null).maybeSingle()
  if (openEntry) return { ok: false, message: "Du er allerede tjekket ind et andet sted. Tjek ud først." }
  const place = await jobPlace(org.id, jobId)
  const hasPlace = Boolean(place && place.lat !== null && place.lng !== null)
  const distance = pos && hasPlace ? distanceMeters(pos.lat, pos.lng, place!.lat!, place!.lng!) : null
  const late = queuedTime(at)
  // Locations that require GPS: no check-in without a position inside the radius (the QR sign still works).
  if (place?.require_gps && hasPlace) {
    const limit = (place.radius_m ?? 200) + Math.min(150, Math.round(pos?.accuracy ?? 0))
    if (!pos) return { ok: false, message: "Her skal du tjekke ind med placering slået til – eller scan QR-skiltet på stedet." }
    if (distance !== null && distance > limit) return { ok: false, message: `Du er ${metres(distance)} fra stedet. Her kan du først tjekke ind, når du er fremme – eller scan QR-skiltet.` }
  }
  const { error } = await db.from("time_entries").insert({
    org_id: org.id,
    job_id: jobId,
    employee_id: user.id,
    ...(late ? { check_in_at: late, synced_late: true } : {}),
    check_in_lat: pos?.lat ?? null,
    check_in_lng: pos?.lng ?? null,
    check_in_accuracy_m: pos?.accuracy ?? null,
    check_in_distance_m: distance,
  })
  if (error) return { ok: false, message: "Kunne ikke tjekke ind. Prøv igen." }
  await db.from("jobs").update({ status: "in_progress", updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", jobId).eq("status", "scheduled")
  // Outside the location's radius (GPS inaccuracy allowed for) or no position at all: the office is told.
  const outside = distance !== null && distance > (place?.radius_m ?? 200) + Math.min(150, Math.round(pos?.accuracy ?? 0))
  if (outside || (!pos && hasPlace)) {
    const { data: me } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle()
    await notifyAdmins(org, { kind: "shift", title: outside ? "Check-in langt fra stedet" : "Check-in uden GPS", body: `${me?.full_name ?? "En medarbejder"} · ${place?.name ?? "vagt"}${outside ? ` · ${metres(distance!)} fra adressen` : " · placering var slået fra"}`, href: "/admin/timer" }, user.id)
  }
  refresh()
  if (!pos) return { ok: true, message: "Tjekket ind uden GPS. Slå placering til næste gang – kontoret har fået besked." }
  if (distance === null) return { ok: true, message: "Tjekket ind. Din position er gemt." }
  return { ok: true, message: outside ? `Tjekket ind, men du er ${metres(distance)} fra stedet. Kontoret har fået besked.` : `Tjekket ind – ${metres(distance)} fra stedet.` }
}

export async function checkOut(entryId: string, pos: Position, note: string, markDone: boolean, extra: { km?: number; breakMin?: number; at?: string } = {}) {
  const { user, org } = await requireRoleAction(["employee", "admin"])
  const db = createAdminClient()
  const { data: entry } = await db.from("time_entries").select("id, job_id, employee_id, check_in_at, check_out_at").eq("org_id", org.id).eq("id", entryId).maybeSingle()
  if (!entry || entry.employee_id !== user.id) return { ok: false, message: "Registreringen findes ikke." }
  if (entry.check_out_at) return { ok: true, message: "Du er allerede tjekket ud." }
  const late = queuedTime(extra.at)
  const outAt = late && new Date(late).getTime() > new Date(entry.check_in_at).getTime() ? late : new Date().toISOString()
  const distance = entry.job_id ? await distanceToJob(org.id, entry.job_id, pos) : null
  const cleanNote = note.trim().slice(0, 2000)
  const { error } = await db
    .from("time_entries")
    .update({ check_out_at: outAt, ...(late ? { synced_late: true } : {}), check_out_lat: pos?.lat ?? null, check_out_lng: pos?.lng ?? null, check_out_distance_m: distance, km: Math.max(0, Math.min(1000, Number(extra.km) || 0)), break_min: Math.max(0, Math.min(240, Math.round(Number(extra.breakMin) || 0))), ...(cleanNote ? { note: cleanNote } : {}) })
    .eq("org_id", org.id)
    .eq("id", entryId)
  if (error) return { ok: false, message: "Kunne ikke tjekke ud. Prøv igen." }
  if (entry.job_id) {
    await db
      .from("jobs")
      .update({ ...(markDone ? { status: "completed", completed_at: new Date().toISOString() } : {}), ...(cleanNote ? { employee_note: cleanNote } : {}), updated_at: new Date().toISOString() })
      .eq("org_id", org.id)
      .eq("id", entry.job_id)
  }
  refresh()
  return { ok: true, message: "Tjekket ud. Tak for i dag!" }
}

/** Check-in by scanning the QR sign at the location (proves presence without GPS). */
export async function qrCheckIn(token: string, jobId: string) {
  const { user, org, ctx } = await requireRoleAction(["employee", "admin"])
  const { getViewAs } = await import("@/lib/view-as")
  if (await getViewAs(ctx)) return { ok: false, message: "Visning er skrivebeskyttet." }
  if (!/^[a-f0-9]{24}$/.test(token)) return { ok: false, message: "Ugyldig QR-kode." }
  const db = createAdminClient()
  const { data: loc } = await db.from("locations").select("id").eq("org_id", org.id).eq("qr_token", token).maybeSingle()
  const { data: job } = loc ? await db.from("jobs").select("id, location_id, status").eq("org_id", org.id).eq("id", jobId).maybeSingle() : { data: null }
  if (!loc || !job || job.location_id !== loc.id || job.status === "cancelled") return { ok: false, message: "QR-koden passer ikke til vagten." }
  try { await assertAssigned(org.id, jobId, user.id) } catch { return { ok: false, message: "Vagten er ikke din." } }
  const { data: openEntry } = await db.from("time_entries").select("id, job_id").eq("org_id", org.id).eq("employee_id", user.id).is("check_out_at", null).maybeSingle()
  if (openEntry) return { ok: false, message: openEntry.job_id === jobId ? "Du er allerede tjekket ind her." : "Du er tjekket ind et andet sted. Tjek ud først." }
  const { error } = await db.from("time_entries").insert({ org_id: org.id, job_id: jobId, employee_id: user.id, method: "qr", check_in_distance_m: 0 })
  if (error) return { ok: false, message: "Kunne ikke tjekke ind. Prøv igen." }
  await db.from("jobs").update({ status: "in_progress", updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", jobId).eq("status", "scheduled")
  refresh()
  return { ok: true, message: "Tjekket ind med QR." }
}

/** Offer one of my shifts to colleagues. I stay on it until someone takes it. */
export async function offerShift(jobId: string, reason: string, targetId?: string) {
  const { user, org, ctx } = await requireRoleAction(["employee", "admin"])
  const { getViewAs } = await import("@/lib/view-as")
  if (await getViewAs(ctx)) return { ok: false, message: "Visning er skrivebeskyttet." }
  try { await assertAssigned(org.id, jobId, user.id) } catch { return { ok: false, message: "Vagten er ikke din." } }
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").select("scheduled_start, status").eq("org_id", org.id).eq("id", jobId).maybeSingle()
  if (!job?.scheduled_start || new Date(job.scheduled_start).getTime() < Date.now() || job.status !== "scheduled") return { ok: false, message: "Vagten kan ikke afgives." }
  // Asked one specific colleague? They must be staff here and not already on the shift.
  let target: string | null = null
  if (targetId && /^[0-9a-f-]{36}$/i.test(targetId) && targetId !== user.id) {
    const [{ data: member }, { data: already }] = await Promise.all([
      db.from("memberships").select("user_id").eq("org_id", org.id).eq("user_id", targetId).neq("role", "customer").maybeSingle(),
      db.from("job_assignments").select("job_id").eq("org_id", org.id).eq("job_id", jobId).eq("employee_id", targetId).maybeSingle(),
    ])
    if (!member) return { ok: false, message: "Kollegaen findes ikke." }
    if (already) return { ok: false, message: "Kollegaen er allerede på vagten." }
    target = targetId
  }
  const { error } = await db.from("shift_handovers").insert({ org_id: org.id, job_id: jobId, employee_id: user.id, reason: reason.trim().slice(0, 300) || null, target_employee_id: target })
  if (error) return { ok: false, message: "Vagten er allerede sat til overtagelse." }
  const { data: me } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle()
  const when = new Date(job.scheduled_start).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  if (target) {
    await notifyUsers(org, [target], { kind: "shift", title: `${me?.full_name?.split(" ")[0] ?? "En kollega"} spørger: kan du tage en vagt?`, body: `${when}${reason ? ` · ${reason.trim().slice(0, 120)}` : ""}. Tryk for at svare.`, href: `/medarbejder/vagt/${jobId}` })
  } else {
    const { data: staff } = await db.from("memberships").select("user_id").eq("org_id", org.id).eq("role", "employee").neq("user_id", user.id)
    await notifyUsers(org, (staff ?? []).map((s) => String(s.user_id)), { kind: "shift", title: "Vagt til overtagelse", body: `${me?.full_name?.split(" ")[0] ?? "En kollega"} kan ikke ${when}. Kan du?`, href: "/medarbejder/vagter?vis=ledige" })
  }
  await notifyAdmins(org, { kind: "shift", title: "Vagt sat til overtagelse", body: `${me?.full_name ?? "En medarbejder"} · ${when}${reason ? ` · ${reason}` : ""}`, href: `/admin/vagtplan?vagt=${jobId}` }, user.id)
  refresh()
  return { ok: true, message: target ? "Din kollega er spurgt. Du bliver på vagten, indtil der er svaret ja." : "Vagten er sat til overtagelse. Du bliver på den, indtil en kollega tager den." }
}

export async function withdrawOffer(handoverId: string) {
  const { user, org } = await requireRoleAction(["employee", "admin"])
  await createAdminClient().from("shift_handovers").update({ status: "withdrawn" }).eq("org_id", org.id).eq("id", handoverId).eq("employee_id", user.id).eq("status", "open")
  refresh()
  return { ok: true, message: "Du beholder vagten." }
}

/** A colleague takes over an offered shift: the swap happens right away. */
export async function takeOverShift(handoverId: string) {
  const { user, org, ctx } = await requireRoleAction(["employee", "admin"])
  const { getViewAs } = await import("@/lib/view-as")
  if (await getViewAs(ctx)) return { ok: false, message: "Visning er skrivebeskyttet." }
  const db = createAdminClient()
  const { data: h } = await db.from("shift_handovers").select("id, job_id, employee_id, status, target_employee_id").eq("org_id", org.id).eq("id", handoverId).maybeSingle()
  if (!h || h.status !== "open") return { ok: false, message: "Vagten er allerede taget." }
  if (h.target_employee_id && h.target_employee_id !== user.id) return { ok: false, message: "Vagten er tilbudt en anden kollega." }
  if (h.employee_id === user.id) return { ok: false, message: "Det er din egen vagt." }
  const { data: claimed } = await db.from("shift_handovers").update({ status: "taken", taken_by: user.id, taken_at: new Date().toISOString() }).eq("id", h.id).eq("status", "open").select("id").maybeSingle()
  if (!claimed) return { ok: false, message: "Vagten blev lige taget af en anden." }
  await db.from("job_assignments").delete().eq("org_id", org.id).eq("job_id", h.job_id).eq("employee_id", h.employee_id)
  await db.from("job_assignments").upsert({ org_id: org.id, job_id: h.job_id, employee_id: user.id }, { onConflict: "job_id,employee_id" })
  const { data: me } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle()
  const name = me?.full_name ?? "En kollega"
  await notifyUsers(org, [h.employee_id], { kind: "shift", title: "Din vagt er overtaget", body: `${name} har taget vagten. Tak!`, href: "/medarbejder/vagter" })
  await notifyAdmins(org, { kind: "shift", title: "Vagt overtaget", body: `${name} har overtaget en vagt.`, href: `/admin/vagtplan?vagt=${h.job_id}` }, user.id)
  refresh()
  return { ok: true, message: "Vagten er din nu." }
}

/** The colleague who was asked directly says no: the offer opens to everyone and the asker is told. */
export async function declineOffer(handoverId: string) {
  const { user, org, ctx } = await requireRoleAction(["employee", "admin"])
  const { getViewAs } = await import("@/lib/view-as")
  if (await getViewAs(ctx)) return { ok: false, message: "Visning er skrivebeskyttet." }
  const db = createAdminClient()
  const { data: h } = await db.from("shift_handovers").update({ target_employee_id: null }).eq("org_id", org.id).eq("id", handoverId).eq("status", "open").eq("target_employee_id", user.id).select("id, job_id, employee_id").maybeSingle()
  if (!h) return { ok: false, message: "Forespørgslen findes ikke længere." }
  const { data: me } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle()
  await notifyUsers(org, [String(h.employee_id)], { kind: "shift", title: `${me?.full_name?.split(" ")[0] ?? "Din kollega"} kan desværre ikke`, body: "Vagten er nu åben for alle kollegaer. Du er på den, indtil en tager den.", href: `/medarbejder/vagt/${h.job_id}` })
  const { data: staff } = await db.from("memberships").select("user_id").eq("org_id", org.id).eq("role", "employee").neq("user_id", user.id).neq("user_id", String(h.employee_id))
  await notifyUsers(org, (staff ?? []).map((s) => String(s.user_id)), { kind: "shift", title: "Vagt til overtagelse", body: "En kollega søger afløser. Kan du?", href: "/medarbejder/vagter?vis=ledige" })
  refresh()
  return { ok: true, message: "Tak for svaret. Din kollega har fået besked." }
}

/** Door and alarm codes are only sent to the phone when the employee taps "Vis kode", and every view is logged. */
export async function revealCodes(jobId: string): Promise<{ ok: boolean; door?: string | null; alarm?: string | null; message?: string }> {
  const { user, org, ctx } = await requireRoleAction(["employee", "admin"])
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return { ok: false, message: "Vagten findes ikke." }
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").select("id, location:locations(id, door_code, alarm_code)").eq("org_id", org.id).eq("id", jobId).maybeSingle()
  const loc = job?.location as unknown as { id: string; door_code: string | null; alarm_code: string | null } | null
  if (!job || !loc) return { ok: false, message: "Vagten har ikke et sted." }
  if (ctx.orgRole !== "admin" && ctx.orgRole !== "owner") {
    try { await assertAssigned(org.id, jobId, user.id) } catch { return { ok: false, message: "Koden vises kun for dem, der er på vagten." } }
  }
  const { getViewAs } = await import("@/lib/view-as")
  if (!(await getViewAs(ctx))) await db.from("code_views").insert({ org_id: org.id, location_id: loc.id, job_id: jobId, user_id: user.id })
  return { ok: true, door: loc.door_code, alarm: loc.alarm_code }
}

/** "Jeg er på vej": the customer gets a notification that the cleaners are coming. Once per visit. */
export async function onMyWay(jobId: string) {
  const { user, org, ctx } = await requireRoleAction(["employee", "admin"])
  const { getViewAs } = await import("@/lib/view-as")
  if (await getViewAs(ctx)) return { ok: false, message: "Visning er skrivebeskyttet." }
  try { await assertAssigned(org.id, jobId, user.id) } catch { return { ok: false, message: "Vagten er ikke din." } }
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").select("id, status, scheduled_start, on_way_at, location:locations(name, customer_id)").eq("org_id", org.id).eq("id", jobId).maybeSingle()
  if (!job?.scheduled_start || job.status !== "scheduled") return { ok: false, message: "Vagten er allerede i gang eller afsluttet." }
  const start = new Date(job.scheduled_start).getTime()
  if (Math.abs(start - Date.now()) > 4 * 3600000) return { ok: false, message: "Du kan sende “på vej” op til 4 timer før start." }
  if (job.on_way_at) return { ok: true, message: "Kunden har allerede fået besked." }
  const { data: hit } = await db.from("jobs").update({ on_way_at: new Date().toISOString(), on_way_by: user.id }).eq("org_id", org.id).eq("id", jobId).is("on_way_at", null).select("id")
  if (!hit?.length) return { ok: true, message: "Kunden har allerede fået besked." }
  const loc = job.location as unknown as { name: string; customer_id: string | null } | null
  const { data: me } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle()
  const first = me?.full_name?.split(" ")[0] ?? "Rengøringen"
  await notifyCustomer(org, loc?.customer_id, { kind: "visit", title: `${first} er på vej`, body: `${loc?.name ?? "Besøget"} · planlagt kl. ${new Date(start).toLocaleTimeString("da-DK", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" })}`, href: "/kunde/besoeg" })
  refresh()
  return { ok: true, message: "Kunden har fået besked om, at du er på vej." }
}
