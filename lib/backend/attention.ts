import { createAdminClient } from "@/lib/supabase/admin"
import { loadBillable } from "@/lib/backend/billing"
import { repeats } from "@/lib/insights"
import { loadOpenEntries } from "@/lib/backend/attendance"
import { metres, wasInside } from "@/lib/geo"
import { addDays, copenhagenToIso, dayKey, todayLocal } from "@/lib/time"

export type Attention = { key: string; tone: "bad" | "warn" | "info"; title: string; sub: string; href: string; entryId?: string; plannedEnd?: string | null; /** Someone to phone about it */ call?: { name: string; phone: string }; /** The shift that lacks people */ jobId?: string }

const day = (iso: string) => new Date(iso).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short" })
const time = (iso: string) => new Date(iso).toLocaleTimeString("da-DK", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" })

/** Everything the office should act on right now, most urgent first. */
export async function loadAttention(orgId: string): Promise<Attention[]> {
  const db = createAdminClient()
  const today = todayLocal()
  const now = new Date().toISOString()
  const weekAhead = copenhagenToIso(addDays(today, 7), "00:00")!
  const threeDaysAgo = copenhagenToIso(addDays(today, -3), "00:00")!
  const [open, { data: upcoming }, { data: far }, { data: worked }, { data: feedback }, { data: supply }, { data: locations }, { data: tasks }, { data: unapproved }] = await Promise.all([
    loadOpenEntries(orgId),
    db.from("jobs").select("id, title, customer_name, scheduled_start, max_staff, location:locations(name)").eq("org_id", orgId).neq("status", "cancelled").gte("scheduled_start", now).lt("scheduled_start", weekAhead).order("scheduled_start").limit(300),
    db.from("time_entries").select("id, employee_id, check_in_at, check_in_distance_m, check_in_accuracy_m, check_in_inside, check_in_reason, check_in_lat, method, job:jobs(location:locations(name, radius_m))").eq("org_id", orgId).is("approved_at", null).gte("check_in_at", copenhagenToIso(addDays(today, -7), "00:00")!).order("check_in_at", { ascending: false }).limit(300),
    db.from("jobs").select("id, title, customer_name, scheduled_start, location:locations(name)").eq("org_id", orgId).in("status", ["in_progress", "completed"]).gte("scheduled_start", threeDaysAgo).lt("scheduled_start", now).order("scheduled_start", { ascending: false }).limit(200),
    db.from("customer_feedback").select("id, message, created_at, location:locations(name)").eq("org_id", orgId).eq("status", "open").order("created_at", { ascending: false }).limit(5),
    db.from("supply_requests").select("id, message, urgent, location:locations(name)").eq("org_id", orgId).neq("status", "done").order("urgent", { ascending: false }).limit(5),
    db.from("locations").select("id, name, lat, customer_id, boundary_source, door_code, key_info, access_notes").eq("org_id", orgId).eq("active", true).limit(500),
    db.from("location_tasks").select("location_id").eq("org_id", orgId).eq("active", true).limit(5000),
    db.from("time_entries").select("id", { count: "exact", head: false }).eq("org_id", orgId).is("approved_at", null).not("check_out_at", "is", null).lt("check_in_at", copenhagenToIso(addDays(today, -7), "00:00")!).limit(1000),
  ])
  const place = (j: { title: string | null; customer_name?: string | null; location: unknown }) => (j.location as { name: string } | null)?.name ?? j.title ?? j.customer_name ?? "Vagt"
  const people = new Set<string>([...open.map((e) => e.employee_id), ...(far ?? []).map((e) => String(e.employee_id))])
  const { data: profiles } = people.size ? await db.from("profiles").select("id, full_name").in("id", [...people]) : { data: [] }
  const name = new Map((profiles ?? []).map((p) => [String(p.id), (p.full_name as string | null) ?? "Medarbejder"]))
  const out: Attention[] = []

  // 0) Somebody is standing at a location and cannot check in
  const { data: asks } = await db.from("notifications").select("title, body, href, created_at").eq("org_id", orgId).like("href", "/admin/tillad/%").gte("created_at", new Date(Date.now() - 12 * 3600000).toISOString()).order("created_at", { ascending: false }).limit(100)
  const waiting = new Map((asks ?? []).map((x) => [String(x.href).split("/").pop()!, x] as const))
  if (waiting.size) {
    const { data: jobs } = await db.from("jobs").select("id, entries:time_entries(id)").eq("org_id", orgId).in("id", [...waiting.keys()]).is("gps_waived_at", null)
    for (const j of jobs ?? []) if (!((j.entries as unknown as unknown[] | null) ?? []).length) { const x = waiting.get(String(j.id))!; out.push({ key: `ask-${j.id}`, tone: "bad", title: String(x.title), sub: `Kl. ${time(String(x.created_at))} · ${String(x.body ?? "")}`.slice(0, 160), href: String(x.href) }) }
  }

  // 1) Still checked in after the planned end
  for (const e of open.filter((x) => x.overdueMin >= 20)) out.push({ key: `open-${e.id}`, tone: e.overdueMin >= 120 ? "bad" : "warn", title: `${name.get(e.employee_id) ?? "En medarbejder"} er ikke tjekket ud`, sub: `${e.place} · ind kl. ${time(e.check_in_at)}${e.plannedEnd ? ` · skulle slutte ${time(e.plannedEnd)}` : ""}`, href: "/admin/timer", entryId: e.id, plannedEnd: e.plannedEnd })

  // 2) Shifts the next 7 days without enough people
  const upIds = (upcoming ?? []).map((j) => String(j.id))
  const { data: asg } = upIds.length ? await db.from("job_assignments").select("job_id").eq("org_id", orgId).in("job_id", upIds) : { data: [] }
  const count = new Map<string, number>()
  for (const a of asg ?? []) count.set(String(a.job_id), (count.get(String(a.job_id)) ?? 0) + 1)
  const gaps = (upcoming ?? []).filter((j) => (count.get(String(j.id)) ?? 0) < Number(j.max_staff ?? 1))
  for (const j of gaps.slice(0, 4)) {
    const have = count.get(String(j.id)) ?? 0
    out.push({ key: `gap-${j.id}`, jobId: String(j.id), tone: have === 0 ? "bad" : "warn", title: have === 0 ? `Ingen på vagten: ${place(j)}` : `Mangler ${Number(j.max_staff ?? 1) - have} på ${place(j)}`, sub: `${day(String(j.scheduled_start))} kl. ${time(String(j.scheduled_start))}`, href: `/admin/vagtplan?visning=tavle&dato=${dayKey(String(j.scheduled_start))}&vagt=${j.id}#folk` })
  }
  if (gaps.length > 4) out.push({ key: "gap-more", tone: "warn", title: `${gaps.length - 4} flere vagter mangler folk`, sub: "De næste 7 dage", href: "/admin/vagtplan" })

  // 3) Check-ins far from the location or without GPS (not yet approved)
  const odd = (far ?? []).filter((e) => {
    if (e.method === "qr") return false
    const radius = (e.job as unknown as { location: { radius_m: number } | null } | null)?.location?.radius_m
    return e.check_in_lat === null || wasInside(e.check_in_inside as boolean | null, e.check_in_distance_m as number | null, radius, e.check_in_accuracy_m as number | null) === false
  })
  for (const e of odd.slice(0, 3)) out.push({ key: `far-${e.id}`, tone: "warn", title: `${name.get(String(e.employee_id)) ?? "En medarbejder"}: ${e.check_in_lat === null ? "check-in uden GPS" : `check-in ${metres(Number(e.check_in_distance_m))} fra stedet`}`, sub: `${(e.job as unknown as { location: { name: string } | null } | null)?.location?.name ?? "Vagt"} · ${day(String(e.check_in_at))} kl. ${time(String(e.check_in_at))}${e.check_in_reason ? ` · “${e.check_in_reason}”` : ""}`, href: "/admin/timer" })

  // 4a) Staffed shifts that should have started, but where nobody has checked in
  const { data: silent } = await db.from("jobs").select("id, title, customer_name, scheduled_start, location:locations(name)").eq("org_id", orgId).eq("status", "scheduled").gte("scheduled_start", copenhagenToIso(addDays(today, -14), "00:00")!).lt("scheduled_start", new Date(Date.now() - 15 * 60000).toISOString()).order("scheduled_start", { ascending: false }).limit(200)
  const silentIds = (silent ?? []).map((j) => String(j.id))
  const [{ data: silentStaff }, { data: silentEntries }] = silentIds.length ? await Promise.all([
    db.from("job_assignments").select("job_id, employee_id").eq("org_id", orgId).in("job_id", silentIds),
    db.from("time_entries").select("job_id").eq("org_id", orgId).in("job_id", silentIds),
  ]) : [{ data: [] }, { data: [] }]
  const started = new Set((silentEntries ?? []).map((e) => String(e.job_id)))
  const missed = (silent ?? []).filter((j) => !started.has(String(j.id)) && (silentStaff ?? []).some((a) => String(a.job_id) === String(j.id)))
  const missedToday = missed.filter((j) => new Date(String(j.scheduled_start)).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" }) === today)
  const awaited = (silentStaff ?? []).filter((a) => missedToday.some((j) => String(j.id) === String(a.job_id)))
  const { data: contacts } = awaited.length ? await db.from("profiles").select("id, full_name, phone").in("id", awaited.map((a) => String(a.employee_id))) : { data: [] }
  const expected = (jobId: string) => { const ids = awaited.filter((a) => String(a.job_id) === jobId).map((a) => String(a.employee_id)); return (contacts ?? []).filter((c) => ids.includes(String(c.id))) }
  const whoMissed = (j: { id: unknown }) => { const e = expected(String(j.id)); return e.length === 1 && e[0].full_name ? String(e[0].full_name).split(" ")[0] : null }
  const callable = (j: { id: unknown }) => { const c = expected(String(j.id)).find((x) => x.phone); return c ? { name: String(c.full_name ?? "medarbejderen").split(" ")[0], phone: String(c.phone) } : undefined }
  for (const j of missedToday.slice(0, 3)) out.push({ key: `silent-${j.id}`, call: callable(j), tone: "bad", title: whoMissed(j) ? `${whoMissed(j)} er ikke mødt på ${place(j)}` : `Ingen har tjekket ind: ${place(j)}`, sub: `Skulle starte i dag kl. ${time(String(j.scheduled_start))}`, href: `/admin/vagtplan?visning=tavle&dato=${today}&vagt=${j.id}#folk` })
  const earlier = missed.length - missedToday.length
  if (earlier > 0) { const f = missed.find((j) => !missedToday.includes(j))!; out.push({ key: "silent-old", tone: "warn", title: `${earlier} vagt${earlier === 1 ? "" : "er"} uden check-in de sidste 14 dage`, sub: `Senest ${place(f)} ${day(String(f.scheduled_start))}. Timerne mangler i lønnen.`, href: "/admin/noegletal?dage=30" }) }

  // 4) Worked shifts without a submitted report
  const wIds = (worked ?? []).map((j) => String(j.id))
  const { data: reps } = wIds.length ? await db.from("cleaning_reports").select("job_id").eq("org_id", orgId).eq("status", "submitted").in("job_id", wIds) : { data: [] }
  const hasRep = new Set((reps ?? []).map((r) => String(r.job_id)))
  const noRep = (worked ?? []).filter((j) => !hasRep.has(String(j.id)))
  if (noRep.length) out.push({ key: "reports", tone: "warn", title: `${noRep.length} vagt${noRep.length === 1 ? "" : "er"} uden rapport`, sub: noRep.slice(0, 3).map((j) => `${place(j)} ${day(String(j.scheduled_start))}`).join(" · "), href: "/admin/rapporter" })

  // 5) Customers and supplies
  for (const f of feedback ?? []) out.push({ key: `fb-${f.id}`, tone: "bad", title: `Kunde har skrevet${(f.location as unknown as { name: string } | null)?.name ? ` · ${(f.location as unknown as { name: string }).name}` : ""}`, sub: String(f.message).slice(0, 110), href: "/admin/feedback" })
  for (const s of supply ?? []) out.push({ key: `sup-${s.id}`, tone: s.urgent ? "bad" : "info", title: `${s.urgent ? "Haster: " : ""}Mangler${(s.location as unknown as { name: string } | null)?.name ? ` på ${(s.location as unknown as { name: string }).name}` : ""}`, sub: String(s.message).slice(0, 110), href: "/admin/forsyning" })

  // 6) Hours waiting for approval for more than a week
  const old = (unapproved ?? []).length
  if (old) out.push({ key: "approve", tone: "info", title: `${old} registrering${old === 1 ? "" : "er"} venter på godkendelse`, sub: "Ældre end en uge – godkend før lønkørsel", href: "/admin/timer?periode=maaned" })

  // 7) Locations that are not set up, so the employees lack information
  const withTasks = new Set((tasks ?? []).map((t) => String(t.location_id)))
  for (const l of (locations ?? []).slice(0, 200)) {
    const missing = [l.lat === null ? "GPS-position" : !l.boundary_source ? "grund på kortet" : "", !l.customer_id ? "kunde" : "", !l.door_code && !l.key_info && !l.access_notes ? "kode/adgang" : "", !withTasks.has(String(l.id)) ? "tjekliste" : ""].filter(Boolean)
    if (missing.length) out.push({ key: `loc-${l.id}`, tone: "info", title: `${l.name}: mangler ${missing.join(", ")}`, sub: "Medarbejderne ser det på vagten", href: missing.includes("tjekliste") && missing.length === 1 ? `/admin/steder/${l.id}` : "/admin/steder" })
  }
  // 8) Completed visits from earlier months that are not on an invoice
  const month = todayLocal().slice(0, 7)
  const billable = await loadBillable(orgId).catch(() => [])
  const late = billable.filter((g) => g.visits.some((v) => dayKey(v.start).slice(0, 7) < month))
  if (late.length) out.push({ key: "bill", tone: "warn", title: `${late.length === 1 ? late[0].customer : `${late.length} kunder`} kan faktureres for sidste måned`, sub: `${late.reduce((t, g) => t + g.visits.length, 0)} udførte besøg er ikke på en faktura`, href: "/admin/fakturaer" })

  // 9) The same task left undone again and again at the same location
  const { data: undone } = await db.from("cleaning_report_items").select("label, report:cleaning_reports!inner(location_id, created_at, status, location:locations(name))").eq("org_id", orgId).eq("done", false).eq("report.status", "submitted").gte("report.created_at", new Date(Date.now() - 30 * 86400000).toISOString()).limit(1000)
  for (const r of repeats((undone ?? []).map((u) => { const rep = u.report as unknown as { location_id: string | null; location: { name: string } | null }; return { label: String(u.label), locationId: rep.location_id, place: rep.location?.name ?? "Sted" } })).slice(0, 3))
    out.push({ key: `rep-${r.locationId}-${r.label}`, tone: "warn", title: `“${r.label}” er ikke lavet ${r.count} gange på ${r.place}`, sub: "De sidste 30 dage. Tal med medarbejderen, eller ret tjeklisten.", href: `/admin/steder/${r.locationId}` })

  const order = { bad: 0, warn: 1, info: 2 }
  return out.sort((a, b) => order[a.tone] - order[b.tone]).slice(0, 14)
}
