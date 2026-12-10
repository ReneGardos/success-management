import Link from "next/link"
import { CalendarCheck, Contact, Eye, FlaskConical, HardHat, MapPin, MousePointerClick } from "lucide-react"
import { requireRolePage } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { listStaff } from "@/lib/backend/staff"
import { todayLocal } from "@/lib/time"

export const dynamic = "force-dynamic"
export const metadata = { title: "Se som" }

const when = (iso: string) => new Date(iso).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

export default async function ViewAsPage() {
  const { org, ctx } = await requireRolePage(["admin"], "/admin/se-som")
  const db = createAdminClient()
  const now = new Date().toISOString()
  const today = todayLocal()
  const [{ staff }, { data: customers }, { data: assignments }, { data: locations }] = await Promise.all([
    listStaff(org.id),
    db.from("customers").select("id, name, company, email").eq("org_id", org.id).neq("status", "former").order("name").limit(500),
    db.from("job_assignments").select("employee_id, job:jobs!inner(id, scheduled_start, status)").eq("org_id", org.id).gte("job.scheduled_start", new Date(Date.now() - 12 * 3600000).toISOString()).neq("job.status", "cancelled").limit(5000),
    db.from("locations").select("id, customer_id").eq("org_id", org.id).not("customer_id", "is", null).limit(2000),
  ])
  // Per employee: shifts today and the next one, so it is clear who has something to test with.
  const shiftInfo = new Map<string, { today: number; next: string | null; upcoming: number }>()
  for (const a of assignments ?? []) {
    const j = a.job as unknown as { scheduled_start: string | null } | null
    if (!j?.scheduled_start) continue
    const info = shiftInfo.get(String(a.employee_id)) ?? { today: 0, next: null, upcoming: 0 }
    const day = new Date(j.scheduled_start).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" })
    if (day === today) info.today++
    if (j.scheduled_start >= now) { info.upcoming++; if (!info.next || j.scheduled_start < info.next) info.next = j.scheduled_start }
    shiftInfo.set(String(a.employee_id), info)
  }
  const people = staff.map((s) => ({ ...s, info: shiftInfo.get(s.id) ?? { today: 0, next: null, upcoming: 0 } })).sort((a, b) => b.info.today - a.info.today || b.info.upcoming - a.info.upcoming || a.name.localeCompare(b.name, "da"))

  // Per customer: locations and the next visit.
  const locsBy = new Map<string, string[]>()
  for (const l of locations ?? []) locsBy.set(String(l.customer_id), [...(locsBy.get(String(l.customer_id)) ?? []), String(l.id)])
  const allLocIds = (locations ?? []).map((l) => String(l.id))
  const { data: visits } = allLocIds.length ? await db.from("jobs").select("location_id, scheduled_start").eq("org_id", org.id).in("location_id", allLocIds).gte("scheduled_start", now).neq("status", "cancelled").order("scheduled_start").limit(2000) : { data: [] }
  const nextByLoc = new Map<string, string>()
  for (const v of visits ?? []) if (!nextByLoc.has(String(v.location_id))) nextByLoc.set(String(v.location_id), String(v.scheduled_start))
  const custs = (customers ?? []).map((c) => {
    const locs = locsBy.get(String(c.id)) ?? []
    const next = locs.map((l) => nextByLoc.get(l)).filter(Boolean).sort()[0] ?? null
    return { ...c, locs: locs.length, next }
  }).sort((a, b) => Number(Boolean(b.next)) - Number(Boolean(a.next)) || b.locs - a.locs || String(a.company || a.name).localeCompare(String(b.company || b.name), "da"))

  const test = ctx.isSuperadmin
  return (
    <main className="admin-shell crm">
      <header className="crm-head">
        <div>
          <p className="crm-kicker">{org.name}</p>
          <h1>Se som</h1>
          <p className="crm-head-sub">Åbn medarbejder-appen eller kundeportalen som en bestemt person.</p>
        </div>
      </header>

      <section className={`vs-mode${test ? " is-test" : ""}`}>
        {test ? <FlaskConical className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
        <div>
          <strong>{test ? "Testtilstand – du kan bruge alt" : "Kun visning"}</strong>
          <p>{test
            ? "Som superadmin kan du tjekke ind, tage billeder, udfylde rapporter og sende beskeder. Alt gemmes som den person, du vælger – brug gerne en testmedarbejder og en testkunde."
            : "Du ser præcis det, personen ser, men knapperne er låst. Kun superadmin kan handle som en anden."}</p>
        </div>
      </section>

      <div className="crm-pairs">
        <article className="crm-card">
          <header className="crm-card-head"><div><h2><HardHat className="size-4 inline" /> Medarbejder-app</h2><p>{people.length} personer · dem med vagter står øverst</p></div></header>
          <ul className="vs-list">
            {people.map((s) => (
              <li key={s.id} className={s.info.today ? "has-today" : ""}>
                <span className="vs-av">{s.name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase()}</span>
                <span className="vs-who">
                  <strong>{s.name}</strong>
                  <small>
                    {s.info.today ? <><CalendarCheck className="size-3 inline" /> {s.info.today} vagt{s.info.today === 1 ? "" : "er"} i dag</>
                      : s.info.next ? <>Næste vagt {when(s.info.next)}</>
                      : "Ingen vagter – siden vil være tom"}
                  </small>
                </span>
                <a className={`crm-btn${s.info.today || s.info.upcoming ? " crm-btn-primary" : ""}`} href={`/org/se-som?type=employee&id=${s.id}`}><MousePointerClick className="size-4" /> {test ? "Åbn som" : "Se som"}</a>
              </li>
            ))}
          </ul>
          {!people.length && <p className="crm-empty">Ingen medarbejdere endnu. <Link href="/admin/brugere">Opret en</Link></p>}
          {people.length > 0 && !people.some((p) => p.info.upcoming || p.info.today) && <p className="crm-empty">Ingen har vagter endnu. Sæt nogen på en vagt i <Link href="/admin/vagtplan">vagtplanen</Link>, så der er noget at teste.</p>}
        </article>

        <article className="crm-card">
          <header className="crm-card-head"><div><h2><Contact className="size-4 inline" /> Kundeportal</h2><p>{custs.length} kunder · dem med besøg står øverst</p></div></header>
          <ul className="vs-list">
            {custs.map((c) => (
              <li key={c.id}>
                <span className="vs-av is-cust">{String(c.company || c.name).slice(0, 2).toUpperCase()}</span>
                <span className="vs-who">
                  <strong>{c.company || c.name}</strong>
                  <small>{c.next ? <>Næste besøg {when(c.next)}</> : c.locs ? <><MapPin className="size-3 inline" /> {c.locs} sted{c.locs === 1 ? "" : "er"} · ingen planlagte besøg</> : "Intet sted endnu – portalen vil være tom"}</small>
                </span>
                <a className={`crm-btn${c.next ? " crm-btn-primary" : ""}`} href={`/org/se-som?type=customer&id=${c.id}`}><MousePointerClick className="size-4" /> {test ? "Åbn som" : "Se som"}</a>
              </li>
            ))}
          </ul>
          {!custs.length && <p className="crm-empty">Ingen kunder endnu. <Link href="/admin/kunder?ny=1">Opret kunde</Link></p>}
        </article>
      </div>
    </main>
  )
}
