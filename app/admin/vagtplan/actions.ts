"use server"

import { randomUUID } from "node:crypto"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireRoleAction } from "@/lib/auth-guard"
import { notifyUsers } from "@/lib/backend/notify"
import { createAdminClient } from "@/lib/supabase/admin"
import { addDays, copenhagenToIso, dayKey, mondayOf } from "@/lib/time"
import { expandDates, MAX_OCCURRENCES, repeatOptions, type RepeatRule } from "@/lib/recurrence"

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim()
const statuses = ["scheduled", "in_progress", "completed", "cancelled"]

/** Only allow returning to the shift plan itself (no open redirects). */
function safeBack(formData: FormData) {
  const back = text(formData, "back")
  if (back === "/admin") return back
  return back.startsWith("/admin/vagtplan") && !back.includes("//") ? back : "/admin/vagtplan"
}

/** Keeps only user IDs that are staff in this organization. */
async function onlyStaff(orgId: string, ids: string[]) {
  if (!ids.length) return []
  const { data } = await createAdminClient().from("memberships").select("user_id").eq("org_id", orgId).neq("role", "customer").in("user_id", ids)
  const ok = new Set((data ?? []).map((m) => String(m.user_id)))
  return ids.filter((id) => ok.has(id))
}

/** A copied shift is a new visit: what happened on the old one (notes, invoice, GPS permission, alerts already sent) must not follow along. */
function freshCopy(job: Record<string, unknown>) {
  const skip = ["id", "created_at", "updated_at", "completed_at", "series_id", "invoice_id", "employee_note", "customer_note", "customer_note_at", "on_way_at", "on_way_by", "late_reminded_at", "missed_notified_at", "gps_waived_at", "gps_waived_by"]
  return Object.fromEntries(Object.entries(job).filter(([k]) => !skip.includes(k)))
}

function refresh() {
  revalidatePath("/admin", "layout")
  revalidatePath("/medarbejder")
}

export async function createShifts(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const back = safeBack(formData)
  const fail = (message: string): never => redirect(`${back}${back.includes("?") ? "&" : "?"}fejl=${encodeURIComponent(message)}`)

  const selected = formData.getAll("dates").map(String).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
  const start = text(formData, "start")
  const end = text(formData, "end")
  const locationId = text(formData, "location_id")
  const address = text(formData, "address")
  if (!selected.length) fail("Vælg mindst én dag i kalenderen.")
  if (!start) fail("Vælg starttidspunkt.")
  if (!locationId && !address) fail("Vælg et sted eller skriv en adresse.")

  const rule = (repeatOptions.some((o) => o.value === text(formData, "repeat")) ? text(formData, "repeat") : "none") as RepeatRule
  const until = text(formData, "until")
  if (rule !== "none" && !/^\d{4}-\d{2}-\d{2}$/.test(until)) fail("Vælg hvor længe vagterne skal gentages.")
  const dates = expandDates(selected, rule, until)
  if (dates.length >= MAX_OCCURRENCES) fail(`For mange vagter på én gang (maks ${MAX_OCCURRENCES}). Vælg en kortere periode.`)

  const db = createAdminClient()
  let locationName: string | null = null
  if (locationId) {
    const { data: loc } = await db.from("locations").select("name").eq("org_id", org.id).eq("id", locationId).maybeSingle()
    if (!loc) fail("Stedet findes ikke.")
    locationName = loc?.name ?? null
  }
  const seriesId = dates.length > 1 ? randomUUID() : null
  const employees = await onlyStaff(org.id, formData.getAll("employees").map(String).filter(Boolean))
  const maxStaff = Math.min(20, Math.max(1, Number(text(formData, "max_staff")) || Math.max(1, employees.length)))
  const isOpen = text(formData, "is_open") === "on" && employees.length < maxStaff

  const rows = dates.map((d) => {
    const startIso = copenhagenToIso(d, start)
    let endIso = end ? copenhagenToIso(d, end) : null
    if (startIso && endIso && endIso <= startIso) endIso = copenhagenToIso(addDays(d, 1), end) // over midnight
    return {
      org_id: org.id,
      title: text(formData, "title") || locationName,
      location_id: locationId || null,
      address: locationId ? null : address,
      customer_name: locationName,
      notes: text(formData, "notes") || null,
      scheduled_start: startIso,
      scheduled_end: endIso,
      status: "scheduled",
      is_open: isOpen,
      max_staff: maxStaff,
      series_id: seriesId,
    }
  })
  const { data: created, error } = await db.from("jobs").insert(rows).select("id")
  if (error || !created) fail(`Vagterne blev ikke oprettet: ${error?.message ?? "ukendt fejl"}`)
  if (employees.length) {
    const { error: assignError } = await db.from("job_assignments").insert(created!.flatMap((job) => employees.map((employee_id) => ({ org_id: org.id, job_id: job.id, employee_id }))))
    if (assignError) fail(`Vagterne er oprettet, men tildeling fejlede: ${assignError.message}`)
    await notifyUsers(org, employees, { kind: "shift", title: created!.length === 1 ? "Du har fået en ny vagt" : `Du har fået ${created!.length} nye vagter`, body: "Se dine vagter i appen.", href: "/medarbejder/vagter" })
  }
  refresh()
  redirect(`${back}${back.includes("?") ? "&" : "?"}oprettet=${created!.length}`)
}

export async function updateShift(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id")
  const week = text(formData, "uge")
  if (!id) return
  const db = createAdminClient()
  const employees = await onlyStaff(org.id, formData.getAll("employees").map(String).filter(Boolean))
  const maxStaff = Math.min(20, Math.max(1, Number(text(formData, "max_staff")) || 1))
  const status = text(formData, "status")
  const date = text(formData, "date")
  const start = text(formData, "start")
  const end = text(formData, "end")

  const update: Record<string, unknown> = {
    title: text(formData, "title") || null,
    notes: text(formData, "notes") || null,
    max_staff: maxStaff,
    is_open: text(formData, "is_open") === "on" && employees.length < maxStaff,
    updated_at: new Date().toISOString(),
  }
  if (statuses.includes(status)) {
    update.status = status
    update.completed_at = status === "completed" ? new Date().toISOString() : null
  }
  if (date && start) {
    update.scheduled_start = copenhagenToIso(date, start)
    let endIso = end ? copenhagenToIso(date, end) : null
    if (endIso && update.scheduled_start && endIso <= (update.scheduled_start as string)) endIso = copenhagenToIso(addDays(date, 1), end)
    update.scheduled_end = endIso
  }
  const { data: updated, error } = await db.from("jobs").update(update).eq("org_id", org.id).eq("id", id).select("id")
  if (error) redirect(`${safeBack(formData)}${safeBack(formData).includes("?") ? "&" : "?"}fejl=${encodeURIComponent(error.message)}`)
  if (!updated?.length) return
  const { data: before } = await db.from("job_assignments").select("employee_id").eq("org_id", org.id).eq("job_id", id)
  const prev = new Set((before ?? []).map((b) => String(b.employee_id)))
  const when = update.scheduled_start ? new Date(update.scheduled_start as string).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""
  if (formData.has("employees_sync")) {
    // Old-style form with checkboxes: the ticked list replaces the people on the shift.
    await db.from("job_assignments").delete().eq("org_id", org.id).eq("job_id", id)
    if (employees.length) await db.from("job_assignments").insert(employees.map((employee_id) => ({ org_id: org.id, job_id: id, employee_id })))
    await notifyUsers(org, employees.filter((e) => !prev.has(e)), { kind: "shift", title: "Du har fået en ny vagt", body: when, href: "/medarbejder/vagter" })
    await notifyUsers(org, employees.filter((e) => prev.has(e)), { kind: "shift", title: "En af dine vagter er ændret", body: when, href: "/medarbejder/vagter" })
    await notifyUsers(org, [...prev].filter((e) => !employees.includes(e)), { kind: "shift", title: "Du er taget af en vagt", body: when, href: "/medarbejder/vagter" })
  } else {
    // People are added and removed with the quick buttons; here only the shift itself changes.
    await db.from("jobs").update({ is_open: text(formData, "is_open") === "on" && prev.size < maxStaff }).eq("org_id", org.id).eq("id", id)
    await notifyUsers(org, [...prev], { kind: "shift", title: "En af dine vagter er ændret", body: when, href: `/medarbejder/vagt/${id}` })
  }
  refresh()
  redirect(`${safeBack(formData)}${safeBack(formData).includes("?") ? "&" : "?"}gemt=1`)
}

export async function deleteShift(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id")
  const week = text(formData, "uge")
  const scope = text(formData, "scope")
  if (!id) return
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").select("series_id, scheduled_start").eq("org_id", org.id).eq("id", id).maybeSingle()
  if (!job) return
  let ids = [id]
  if (scope === "series" && job?.series_id) {
    const { data: future } = await db.from("jobs").select("id").eq("org_id", org.id).eq("series_id", job.series_id).gte("scheduled_start", job.scheduled_start)
    ids = (future ?? []).map((j) => String(j.id))
  }
  await db.from("job_assignments").delete().eq("org_id", org.id).in("job_id", ids)
  await db.from("time_entries").update({ job_id: null }).eq("org_id", org.id).in("job_id", ids)
  await db.from("jobs").delete().eq("org_id", org.id).in("id", ids)
  refresh()
  redirect(`${safeBack(formData)}${safeBack(formData).includes("?") ? "&" : "?"}slettet=${ids.length}`)
}

/** One tap in the shift panel: put one employee on a shift, or take one off. Optionally the same for the rest of the series. */
export async function setShiftStaff(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const back = safeBack(formData)
  const sep = back.includes("?") ? "&" : "?"
  const id = text(formData, "id")
  const employeeId = text(formData, "employee_id")
  const mode = text(formData, "mode") === "remove" ? "remove" : "add"
  const series = text(formData, "scope") === "series"
  const uuid = /^[0-9a-f-]{36}$/i
  if (!uuid.test(id) || !uuid.test(employeeId)) redirect(back)
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").select("id, series_id, scheduled_start, max_staff").eq("org_id", org.id).eq("id", id).maybeSingle()
  if (!job) redirect(back)
  if (mode === "add" && !(await onlyStaff(org.id, [employeeId])).length) redirect(`${back}${sep}fejl=${encodeURIComponent("Medarbejderen findes ikke.")}`)
  let jobs: { id: string; max_staff: number | null; scheduled_start: string | null }[] = [job!]
  if (series && job!.series_id) {
    const { data: rest } = await db.from("jobs").select("id, max_staff, scheduled_start").eq("org_id", org.id).eq("series_id", job!.series_id).gte("scheduled_start", job!.scheduled_start).neq("status", "cancelled").limit(400)
    jobs = rest ?? jobs
  }
  const ids = jobs.map((j) => String(j.id))
  const { data: existing } = await db.from("job_assignments").select("job_id, employee_id").eq("org_id", org.id).in("job_id", ids)
  const count = new Map<string, number>()
  const has = new Set<string>()
  for (const a of existing ?? []) {
    count.set(String(a.job_id), (count.get(String(a.job_id)) ?? 0) + 1)
    if (a.employee_id === employeeId) has.add(String(a.job_id))
  }
  const { data: who } = await db.from("profiles").select("full_name").eq("id", employeeId).maybeSingle()
  const first = (who?.full_name ?? "Medarbejderen").split(" ")[0]
  const when = job!.scheduled_start ? new Date(job!.scheduled_start).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""
  let n = 0
  if (mode === "add") {
    const add = ids.filter((j) => !has.has(j))
    n = add.length
    if (add.length) {
      const { error } = await db.from("job_assignments").insert(add.map((job_id) => ({ org_id: org.id, job_id, employee_id: employeeId })))
      if (error) redirect(`${back}${sep}fejl=${encodeURIComponent(error.message)}`)
      // More people than planned: the shift simply grows. Full shifts are no longer open.
      for (const j of jobs.filter((x) => add.includes(String(x.id)))) {
        const now = (count.get(String(j.id)) ?? 0) + 1
        if (now >= Number(j.max_staff ?? 1)) await db.from("jobs").update({ is_open: false, max_staff: Math.min(20, Math.max(now, Number(j.max_staff ?? 1))) }).eq("org_id", org.id).eq("id", j.id)
      }
      await notifyUsers(org, [employeeId], { kind: "shift", title: add.length === 1 ? "Du har fået en ny vagt" : `Du har fået ${add.length} nye vagter`, body: add.length === 1 ? when : `Første gang ${when}`, href: add.length === 1 ? `/medarbejder/vagt/${add[0]}` : "/medarbejder/vagter" })
    }
  } else {
    const remove = ids.filter((j) => has.has(j))
    n = remove.length
    if (remove.length) {
      await db.from("job_assignments").delete().eq("org_id", org.id).eq("employee_id", employeeId).in("job_id", remove)
      await db.from("shift_handovers").update({ status: "withdrawn" }).eq("org_id", org.id).eq("employee_id", employeeId).eq("status", "open").in("job_id", remove)
      await notifyUsers(org, [employeeId], { kind: "shift", title: remove.length === 1 ? "Du er taget af en vagt" : `Du er taget af ${remove.length} vagter`, body: remove.length === 1 ? when : `Fra ${when}`, href: "/medarbejder/vagter" })
    }
  }
  refresh()
  redirect(`${back}${sep}vagt=${id}&tildelt=${encodeURIComponent(mode === "add" ? `${first} er sat på ${n === 1 ? "vagten" : `${n} vagter`}` : `${first} er taget af ${n === 1 ? "vagten" : `${n} vagter`}`)}`)
}

/** Assign (or remove) one employee on the existing shifts of the selected days. */
export async function assignEmployeeToDays(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const back = safeBack(formData)
  const sep = back.includes("?") ? "&" : "?"
  const employeeId = text(formData, "employee_id")
  const mode = text(formData, "mode") === "remove" ? "remove" : "add"
  const scope = text(formData, "scope")
  const locationId = text(formData, "location_id")
  const dates = formData.getAll("dates").map(String).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
  if (!employeeId || !(await onlyStaff(org.id, [employeeId])).length) redirect(`${back}${sep}fejl=${encodeURIComponent("Vælg en medarbejder.")}`)
  if (!dates.length) redirect(`${back}${sep}fejl=${encodeURIComponent("Vælg mindst én dag.")}`)

  const db = createAdminClient()
  // Fetch shifts in the outer date range, then keep only those on the selected local days.
  const from = copenhagenToIso(dates[0], "00:00")!
  const to = copenhagenToIso(addDays(dates[dates.length - 1], 1), "00:00")!
  let query = db.from("jobs").select("id, scheduled_start, max_staff, status").eq("org_id", org.id).gte("scheduled_start", from).lt("scheduled_start", to).neq("status", "cancelled")
  if (locationId) query = query.eq("location_id", locationId)
  const { data: jobs, error } = await query
  if (error) redirect(`${back}${sep}fejl=${encodeURIComponent(error.message)}`)
  const daySet = new Set(dates)
  const local = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" })
  let targets = (jobs ?? []).filter((j) => j.scheduled_start && daySet.has(local(j.scheduled_start)))
  const ids = targets.map((j) => String(j.id))
  const { data: existing } = ids.length ? await db.from("job_assignments").select("job_id, employee_id").eq("org_id", org.id).in("job_id", ids) : { data: [] }
  const countByJob = new Map<string, number>()
  const mine = new Set<string>()
  for (const a of existing ?? []) {
    countByJob.set(String(a.job_id), (countByJob.get(String(a.job_id)) ?? 0) + 1)
    if (a.employee_id === employeeId) mine.add(String(a.job_id))
  }

  if (mode === "remove") {
    const remove = targets.filter((j) => mine.has(String(j.id))).map((j) => String(j.id))
    if (remove.length) {
      await db.from("job_assignments").delete().eq("org_id", org.id).eq("employee_id", employeeId).in("job_id", remove)
      await db.from("jobs").update({ is_open: true }).eq("org_id", org.id).in("id", remove)
    }
    refresh()
    redirect(`${back}${sep}tildelt=${encodeURIComponent(`Fjernet fra ${remove.length} vagt${remove.length === 1 ? "" : "er"}`)}`)
  }

  if (scope === "open") targets = targets.filter((j) => (countByJob.get(String(j.id)) ?? 0) < Number(j.max_staff ?? 1))
  const add = targets.filter((j) => !mine.has(String(j.id)))
  if (add.length) {
    const { error: insertError } = await db.from("job_assignments").insert(add.map((j) => ({ org_id: org.id, job_id: j.id, employee_id: employeeId })))
    if (insertError) redirect(`${back}${sep}fejl=${encodeURIComponent(insertError.message)}`)
    await notifyUsers(org, [employeeId], { kind: "shift", title: add.length === 1 ? "Du har fået en ny vagt" : `Du har fået ${add.length} nye vagter`, body: "Se dine vagter i appen.", href: "/medarbejder/vagter" })
    const full = add.filter((j) => (countByJob.get(String(j.id)) ?? 0) + 1 >= Number(j.max_staff ?? 1)).map((j) => String(j.id))
    if (full.length) await db.from("jobs").update({ is_open: false }).eq("org_id", org.id).in("id", full)
  }
  refresh()
  const none = targets.length === 0 ? " – der var ingen vagter på de valgte dage. Brug 'Opret nye vagter' i stedet." : ""
  redirect(`${back}${sep}tildelt=${encodeURIComponent(`Tildelt ${add.length} vagt${add.length === 1 ? "" : "er"}${none}`)}`)
}

/**
 * Drag-and-drop on the board: move a shift to another day (same clock time) and/or
 * from one employee row to another. `from`/`to` = "" means the "unstaffed" row.
 */
/** Warning text if any of the people now have another overlapping shift or approved absence that day. */
async function conflictsFor(orgId: string, jobId: string, people: string[], startIso: string, endIso: string | null) {
  if (!people.length) return ""
  const db = createAdminClient()
  const s = new Date(startIso).getTime()
  const e = endIso ? new Date(endIso).getTime() : s + 3600000
  const day = new Date(startIso).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" })
  const [{ data: other }, { data: away }, { data: names }] = await Promise.all([
    db.from("job_assignments").select("employee_id, job:jobs!inner(id, scheduled_start, scheduled_end, status)").eq("org_id", orgId).in("employee_id", people).neq("job_id", jobId).gte("job.scheduled_start", new Date(s - 24 * 3600000).toISOString()).lte("job.scheduled_start", new Date(e).toISOString()).limit(200),
    db.from("employee_absences").select("employee_id").eq("org_id", orgId).in("employee_id", people).eq("status", "approved").lte("starts_on", day).gte("ends_on", day),
    db.from("profiles").select("id, full_name").in("id", people),
  ])
  const first = (id: string) => String((names ?? []).find((n) => n.id === id)?.full_name ?? "Medarbejderen").split(" ")[0]
  const clash = new Set<string>()
  for (const o of other ?? []) {
    const j = o.job as unknown as { scheduled_start: string | null; scheduled_end: string | null; status: string } | null
    if (!j?.scheduled_start || j.status === "cancelled") continue
    const os = new Date(j.scheduled_start).getTime()
    const oe = j.scheduled_end ? new Date(j.scheduled_end).getTime() : os + 3600000
    if (os < e && oe > s) clash.add(String(o.employee_id))
  }
  const absent = new Set((away ?? []).map((a) => String(a.employee_id)))
  const parts = [
    ...[...clash].map((id) => `${first(id)} har en anden vagt på samme tid`),
    ...[...absent].map((id) => `${first(id)} har fravær den dag`),
  ]
  return parts.length ? ` Obs: ${parts.join(", ")}.` : ""
}

export async function moveShift(input: { jobId: string; toDate: string; from: string; to: string; copy?: boolean }): Promise<{ ok: boolean; message: string }> {
  const { org } = await requireRoleAction(["admin"])
  const { jobId, toDate, from, to } = input
  const uuid = /^[0-9a-f-]{36}$/i
  if (!uuid.test(jobId) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || (from && !uuid.test(from)) || (to && !uuid.test(to))) return { ok: false, message: "Ugyldig flytning." }
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").select("*").eq("org_id", org.id).eq("id", jobId).maybeSingle()
  if (!job?.scheduled_start) return { ok: false, message: "Vagten findes ikke." }
  if (to && !(await onlyStaff(org.id, [to])).length) return { ok: false, message: "Medarbejderen findes ikke." }
  const time = new Date(job.scheduled_start).toLocaleTimeString("sv-SE", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" })
  const start = copenhagenToIso(toDate, time)!
  const dur = job.scheduled_end ? new Date(job.scheduled_end).getTime() - new Date(job.scheduled_start).getTime() : 0
  const end = dur ? new Date(new Date(start).getTime() + dur).toISOString() : null
  const when = new Date(start).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

  // Copy (Alt/⌥-drag): a new one-off shift on the target day/person.
  if (input.copy) {
    const { data: made, error } = await db.from("jobs").insert({ ...freshCopy(job), scheduled_start: start, scheduled_end: end, status: "scheduled", series_id: null }).select("id").single()
    if (error || !made) return { ok: false, message: "Kunne ikke kopiere vagten." }
    if (to) await db.from("job_assignments").insert({ org_id: org.id, job_id: made.id, employee_id: to })
    if (to) await notifyUsers(org, [to], { kind: "shift", title: "Du har fået en ny vagt", body: when, href: "/medarbejder/vagter" })
    refresh()
    const warn = to ? await conflictsFor(org.id, String(made.id), [to], start, end) : ""
    return { ok: !warn, message: `Kopieret til ${when}.${warn}` }
  }

  const moved = start !== new Date(job.scheduled_start).toISOString()
  if (moved) await db.from("jobs").update({ scheduled_start: start, scheduled_end: end, updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", jobId)
  const { data: current } = await db.from("job_assignments").select("employee_id").eq("org_id", org.id).eq("job_id", jobId)
  const staffNow = new Set((current ?? []).map((c) => String(c.employee_id)))
  if (from !== to) {
    if (from) { await db.from("job_assignments").delete().eq("org_id", org.id).eq("job_id", jobId).eq("employee_id", from); staffNow.delete(from) }
    if (to && !staffNow.has(to)) { await db.from("job_assignments").insert({ org_id: org.id, job_id: jobId, employee_id: to }); staffNow.add(to) }
    await db.from("jobs").update({ is_open: staffNow.size < Number(job.max_staff ?? 1) ? job.is_open || !to : false }).eq("org_id", org.id).eq("id", jobId)
    if (from) await notifyUsers(org, [from], { kind: "shift", title: "Du er taget af en vagt", body: when, href: "/medarbejder/vagter" })
    if (to) await notifyUsers(org, [to], { kind: "shift", title: "Du har fået en ny vagt", body: when, href: "/medarbejder/vagter" })
  }
  if (moved) await notifyUsers(org, [...staffNow].filter((e) => e !== to), { kind: "shift", title: "En af dine vagter er flyttet", body: when, href: "/medarbejder/vagter" })
  refresh()
  const warn = await conflictsFor(org.id, jobId, to ? [to] : moved ? [...staffNow] : [], start, end)
  return { ok: !warn, message: `${moved ? `Flyttet til ${when}.` : "Opdateret."}${warn}` }
}

/** Copies every shift in one week (Mon–Sun) to another week: same weekday, same clock time. Existing identical shifts are skipped. */
export async function copyWeek(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const back = safeBack(formData)
  const sep = back.includes("?") ? "&" : "?"
  const fail = (m: string): never => redirect(`${back}${sep}fejl=${encodeURIComponent(m)}`)
  const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)
  if (!isDay(text(formData, "from")) || !isDay(text(formData, "to"))) fail("Vælg en uge at kopiere til.")
  const from = mondayOf(text(formData, "from"))
  const to = mondayOf(text(formData, "to"))
  if (from === to) fail("Vælg en anden uge end den, du kopierer fra.")
  const withStaff = text(formData, "with_staff") === "on"
  const db = createAdminClient()
  const { data: source } = await db.from("jobs").select("*").eq("org_id", org.id).neq("status", "cancelled").gte("scheduled_start", copenhagenToIso(from, "00:00")!).lt("scheduled_start", copenhagenToIso(addDays(from, 7), "00:00")!).order("scheduled_start").limit(500)
  if (!source?.length) fail("Der er ingen vagter i ugen at kopiere.")
  const { data: existing } = await db.from("jobs").select("location_id, title, scheduled_start").eq("org_id", org.id).neq("status", "cancelled").gte("scheduled_start", copenhagenToIso(to, "00:00")!).lt("scheduled_start", copenhagenToIso(addDays(to, 7), "00:00")!).limit(1000)
  const key = (j: { location_id: string | null; title: string | null; scheduled_start: string | null }) => `${j.location_id ?? j.title ?? ""}|${j.scheduled_start ? new Date(j.scheduled_start).toISOString() : ""}`
  const taken = new Set((existing ?? []).map(key))
  const clock = (iso: string) => new Date(iso).toLocaleTimeString("sv-SE", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" })
  const dayIndex = (day: string) => Math.round((new Date(`${day}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86400000)
  const { data: asg } = withStaff ? await db.from("job_assignments").select("job_id, employee_id").eq("org_id", org.id).in("job_id", source!.map((j) => j.id)) : { data: [] }
  const staffOf = new Map<string, string[]>()
  for (const a of asg ?? []) staffOf.set(String(a.job_id), [...(staffOf.get(String(a.job_id)) ?? []), String(a.employee_id)])
  // People with approved absence in the target week are left off (the shift then shows as missing staff).
  const { data: absences } = withStaff ? await db.from("employee_absences").select("employee_id, starts_on, ends_on").eq("org_id", org.id).eq("status", "approved").lte("starts_on", addDays(to, 6)).gte("ends_on", to) : { data: [] }
  const away = (emp: string, day: string) => (absences ?? []).some((a) => a.employee_id === emp && a.starts_on <= day && a.ends_on >= day)

  let made = 0, skipped = 0, leftOff = 0
  const perEmployee = new Map<string, number>()
  for (const j of source!) {
    const srcDay = dayKey(j.scheduled_start)
    const day = addDays(to, dayIndex(srcDay))
    const start = copenhagenToIso(day, clock(j.scheduled_start))!
    const dur = j.scheduled_end ? new Date(j.scheduled_end).getTime() - new Date(j.scheduled_start).getTime() : 0
    const end = dur ? new Date(new Date(start).getTime() + dur).toISOString() : null
    if (taken.has(key({ location_id: j.location_id, title: j.title, scheduled_start: start }))) { skipped++; continue }
    const people = (staffOf.get(String(j.id)) ?? []).filter((e) => { if (away(e, day)) { leftOff++; return false } return true })
    const { data: row, error } = await db.from("jobs").insert({ ...freshCopy(j), scheduled_start: start, scheduled_end: end, status: "scheduled", series_id: null, is_open: withStaff ? (people.length < Number(j.max_staff ?? 1) ? j.is_open : false) : true }).select("id").single()
    if (error || !row) continue
    made++
    if (people.length) {
      await db.from("job_assignments").insert(people.map((employee_id) => ({ org_id: org.id, job_id: row.id, employee_id })))
      for (const e of people) perEmployee.set(e, (perEmployee.get(e) ?? 0) + 1)
    }
  }
  const week = new Date(`${to}T12:00:00Z`).toLocaleDateString("da-DK", { day: "numeric", month: "short", timeZone: "UTC" })
  for (const [emp, n] of perEmployee) await notifyUsers(org, [emp], { kind: "shift", title: n === 1 ? "Du har fået en ny vagt" : `Du har fået ${n} nye vagter`, body: `Ugen fra ${week}. Se dem i kalenderen.`, href: `/medarbejder/vagter?md=${to.slice(0, 7)}&dag=${to}` })
  refresh()
  const target = back.replace(/dato=\d{4}-\d{2}-\d{2}/, `dato=${to}`)
  redirect(`${target}${target.includes("?") ? "&" : "?"}tildelt=${encodeURIComponent(`${made} vagt${made === 1 ? "" : "er"} kopieret${skipped ? `, ${skipped} fandtes allerede` : ""}${leftOff ? `, ${leftOff} uden medarbejder pga. fravær` : ""}`)}`)
}
