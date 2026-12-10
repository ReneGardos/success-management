import Link from "next/link"
import { CalendarClock, CalendarX2, ClipboardList, MapPin, MessageSquareText } from "lucide-react"
import { createAdminClient } from "@/lib/supabase/admin"
import { customerPortal } from "@/lib/portal"
import { calendarFeed } from "@/lib/backend/calendar"
import { formatDay, formatTime } from "@/lib/time"
import CalendarSubscribe from "@/components/calendar-subscribe"
import { requestVisitChange, saveVisitNote } from "../actions"
import MonthCalendar, { monthGrid, validMonth, type DayMarks } from "@/components/month-calendar"
import { copenhagenToIso, dayKey, todayLocal } from "@/lib/time"

export const dynamic = "force-dynamic"
export const metadata = { title: "Besøg" }

const statusText: Record<string, string> = { pending: "Venter på svar", approved: "Godkendt", declined: "Afvist" }

export default async function CustomerVisits({ searchParams }: { searchParams: Promise<{ sendt?: string; fejl?: string; md?: string; dag?: string; besked?: string }> }) {
  const p = await customerPortal("/kunde/besoeg")
  const sp = await searchParams
  const db = createAdminClient()
  const locs = p.locIds.length ? p.locIds : ["00000000-0000-0000-0000-000000000000"]
  const until = new Date(Date.now() + 70 * 86400000).toISOString()
  const [{ data: jobs }, { data: requests }, feed] = await Promise.all([
    db.from("jobs").select("id, title, scheduled_start, scheduled_end, status, customer_note, on_way_at, location:locations(name)").eq("org_id", p.org.id).in("location_id", locs).gte("scheduled_start", new Date(Date.now() - 6 * 3600000).toISOString()).neq("status", "completed").lte("scheduled_start", until).order("scheduled_start").limit(40),
    db.from("visit_requests").select("id, job_id, kind, wish_date, note, status, created_at").eq("org_id", p.org.id).in("customer_id", p.ids).order("created_at", { ascending: false }).limit(30),
    p.preview || !p.customerIds[0] ? Promise.resolve(null) : calendarFeed(p.org.id, p.user.id, "customer", p.customerIds[0]),
  ])
  const jobIds = (jobs ?? []).map((j) => String(j.id))
  const { data: crew } = jobIds.length ? await db.from("job_assignments").select("job_id, employee_id").eq("org_id", p.org.id).in("job_id", jobIds) : { data: [] }
  const crewIds = [...new Set((crew ?? []).map((c) => String(c.employee_id)))]
  const { data: crewNames } = crewIds.length ? await db.from("profiles").select("id, full_name").in("id", crewIds) : { data: [] }
  const first = new Map((crewNames ?? []).map((n) => [String(n.id), String(n.full_name ?? "").split(" ")[0]]))
  const who = (jobId: string) => (crew ?? []).filter((c) => String(c.job_id) === jobId).map((c) => first.get(String(c.employee_id))).filter(Boolean).join(" og ")
  const pendingFor = new Map((requests ?? []).filter((r) => r.status === "pending").map((r) => [r.job_id, r]))
  const minDate = new Date().toISOString().slice(0, 10)
  // Month calendar: every visit in the month, past ones link to their report.
  const today = todayLocal()
  const sel = sp.dag && /^\d{4}-\d{2}-\d{2}$/.test(sp.dag) ? sp.dag : today
  const month = validMonth(sp.md, sel.slice(0, 7))
  const grid = monthGrid(month)
  const { data: monthJobs } = await db.from("jobs").select("id, title, scheduled_start, scheduled_end, status, location:locations(name)").eq("org_id", p.org.id).in("location_id", locs).gte("scheduled_start", copenhagenToIso(grid.start, "00:00")!).lt("scheduled_start", copenhagenToIso(grid.end, "00:00")!).order("scheduled_start").limit(300)
  const mIds = (monthJobs ?? []).map((j) => String(j.id))
  const { data: monthReports } = mIds.length ? await db.from("cleaning_reports").select("job_id, public_token").eq("org_id", p.org.id).in("job_id", mIds).eq("status", "submitted").eq("customer_visible", true) : { data: [] }
  const reportFor = new Map((monthReports ?? []).map((r) => [String(r.job_id), String(r.public_token)]))
  const marks: Record<string, DayMarks> = {}
  for (const j of monthJobs ?? []) (marks[dayKey(String(j.scheduled_start))] ??= { dots: [] }).dots.push(j.status === "cancelled" ? "cancel" : j.status === "completed" || reportFor.has(String(j.id)) ? "done" : "mine")
  const dayJobs = (monthJobs ?? []).filter((j) => dayKey(String(j.scheduled_start)) === sel)
  const here = `/kunde/besoeg?md=${month}&dag=${sel}`
  return (
    <main className="pt-page">
      <header className="pt-head"><h1>Besøg</h1><p>Jeres planlagte rengøringer. Skal et besøg flyttes eller springes over, så sig til her.</p></header>
      {sp.sendt && <p className="field-ok" role="status">Tak! Vi har fået jeres ønske og vender tilbage hurtigst muligt.</p>}
      {sp.fejl && <p className="field-err" role="alert">{sp.fejl}</p>}
      <div className="pt-cta"><CalendarSubscribe feed={feed} label="Tilføj besøg til min kalender" /></div>
      {sp.besked && <p className="field-ok" role="status">Jeres besked er gemt og vises for rengøringen på besøget.</p>}
      <section className="pt-card">
        <MonthCalendar month={month} today={today} selected={sel} marks={marks} href={(m, d) => `/kunde/besoeg?md=${m}${d ? `&dag=${d}` : ""}`} legend={[{ cls: "", label: "Planlagt besøg" }, { cls: "is-done", label: "Udført" }]} />
        <h2 style={{ marginTop: 14, textTransform: "capitalize" }}>{new Date(`${sel}T12:00:00Z`).toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}</h2>
        <ul className="pt-mini">
          {dayJobs.map((j) => (
            <li key={j.id}>
              <span><strong>{formatTime(String(j.scheduled_start))}{j.scheduled_end ? `–${formatTime(String(j.scheduled_end))}` : ""} · {(j.location as unknown as { name: string } | null)?.name ?? j.title}</strong><small>{j.status === "cancelled" ? "Aflyst" : j.status === "completed" ? "Udført" : j.status === "in_progress" ? "I gang nu" : "Planlagt"}</small></span>
              <b>{reportFor.has(String(j.id)) ? <a href={`/r/${reportFor.get(String(j.id))}`} className="pt-link"><ClipboardList className="size-4 inline" /> Se rapport</a> : j.status === "completed" ? <span className="pt-muted">Rapport på vej</span> : null}</b>
            </li>
          ))}
          {!dayJobs.length && <li className="pt-empty">Ingen besøg denne dag. Dage med en prik har et besøg. <Link href="/kunde/bestil" className="pt-link">Bestil ekstra</Link></li>}
        </ul>
      </section>
      <section className="pt-card">
        <h2>Kommende besøg</h2>
        <ul className="pt-visits">
          {(jobs ?? []).map((j) => {
            const pend = pendingFor.get(j.id)
            const cancelled = j.status === "cancelled"
            return (
              <li key={j.id} className={cancelled ? "is-cancelled" : ""}>
                <div className="pt-visit-main">
                  <span className="pt-visit-date"><b>{new Date(j.scheduled_start!).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", day: "numeric" })}</b><small>{new Date(j.scheduled_start!).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", month: "short" })}</small></span>
                  <span className="pt-visit-tx"><strong>{formatDay(j.scheduled_start!)}</strong><small>{formatTime(j.scheduled_start!)}{j.scheduled_end ? `–${formatTime(j.scheduled_end)}` : ""} · <MapPin className="size-3 inline" /> {(j.location as unknown as { name: string } | null)?.name ?? j.title}{who(String(j.id)) ? ` · ${who(String(j.id))} kommer` : ""}</small></span>
                  {j.status === "in_progress" ? <span className="pt-pill s-in_progress">I gang nu</span> : j.on_way_at ? <span className="pt-pill s-in_progress">På vej</span> : null}
                  {cancelled ? <span className="pt-pill s-cancelled">Aflyst</span> : pend ? <span className="pt-pill a-pending">{pend.kind === "skip" ? "Spring over" : "Flyt"} · venter</span> : null}
                </div>
                {!cancelled && !p.preview && (
                  <details className="pt-visit-change" open={Boolean(j.customer_note)}>
                    <summary><MessageSquareText className="size-4 inline" /> {j.customer_note ? "Jeres besked til rengøringen" : "Besked til rengøringen"}</summary>
                    <form action={saveVisitNote} className="rv-form vn-form">
                      <input type="hidden" name="job_id" value={j.id} />
                      <input type="hidden" name="back" value={here} />
                      <textarea name="customer_note" rows={2} maxLength={600} defaultValue={j.customer_note ?? ""} placeholder="Fx: Mødelokale 2 skal bruges kl. 8 – tag det først. Ekstra grundigt i køkkenet." />
                      <button type="submit" className="field-btn">{j.customer_note ? "Gem ændring" : "Gem besked"}</button>
                    </form>
                  </details>
                )}
                {!cancelled && !pend && !p.preview && (
                  <details className="pt-visit-change">
                    <summary>Flyt eller spring over</summary>
                    <form action={requestVisitChange} className="rv-form">
                      <input type="hidden" name="job_id" value={j.id} />
                      <div className="pt-seg-radio">
                        <label><input type="radio" name="kind" value="move" defaultChecked /><span><CalendarClock className="size-4 inline" /> Flyt</span></label>
                        <label><input type="radio" name="kind" value="skip" /><span><CalendarX2 className="size-4 inline" /> Spring over</span></label>
                      </div>
                      <div className="pt-two">
                        <label>Ønsket dato (ved flyt)<input type="date" name="wish_date" min={minDate} /></label>
                        <label>Tidspunkt<input type="time" name="wish_time" /></label>
                      </div>
                      <textarea name="note" rows={2} placeholder="Evt. besked" maxLength={500} />
                      <button type="submit" className="field-btn field-btn-primary">Send ønske</button>
                    </form>
                  </details>
                )}
              </li>
            )
          })}
          {!jobs?.length && <li className="pt-empty">Ingen planlagte besøg de næste 10 uger.</li>}
        </ul>
      </section>
      {(requests ?? []).some((r) => r.status !== "pending") && (
        <section className="pt-card">
          <h2>Tidligere ønsker</h2>
          <ul className="pt-mini">
            {(requests ?? []).filter((r) => r.status !== "pending").map((r) => <li key={r.id}><span><strong>{r.kind === "skip" ? "Spring over" : `Flyt${r.wish_date ? ` til ${new Date(`${r.wish_date}T12:00:00Z`).toLocaleDateString("da-DK", { day: "numeric", month: "short" })}` : ""}`}</strong><small>{new Date(r.created_at).toLocaleDateString("da-DK")}{r.note ? ` · ${r.note}` : ""}</small></span><b><span className={`pt-pill a-${r.status}`}>{statusText[r.status]}</span></b></li>)}
          </ul>
        </section>
      )}
    </main>
  )
}
