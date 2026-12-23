import Link from "next/link"
import { Plus } from "lucide-react"
import { requireRolePage } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadShifts, shiftName } from "@/lib/backend/shifts"
import { listStaff } from "@/lib/backend/staff"
import { kr } from "@/lib/backend/quotes"
import { loadAttention, type Attention } from "@/lib/backend/attention"
import { loadBillable } from "@/lib/backend/billing"
import { loadInsights } from "@/lib/backend/insights"
import { staffingNeeds } from "@/lib/backend/staffing"
import { summarize } from "@/lib/insights"
import { loadAiSettings } from "@/lib/ai/who"
import { vapidPublicKey } from "@/lib/backend/push"
import { buildDay, urgentText } from "@/lib/day-board"
import { addDays, copenhagenToIso, dayKey, formatTime, mondayOf, todayLocal } from "@/lib/time"
import AskJarvis from "@/components/ask-jarvis"
import AutoRefresh from "@/components/auto-refresh"
import DayTimeline from "@/components/day-timeline"
import PushPrompt from "@/components/push-prompt"
import { closeEntry } from "./timer/actions"
import { setShiftStaff } from "./vagtplan/actions"
import "./overblik.css"

export const dynamic = "force-dynamic"
export const metadata = { title: "Overblik" }

const H = 3600000
const money = (n: number) => kr(n).replace(",00 kr.", " kr.")
const num = (n: number) => n.toLocaleString("da-DK", { maximumFractionDigits: 1 })
const greeting = () => { const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Copenhagen" }).format(new Date())); return h < 10 ? "Godmorgen" : h < 18 ? "Goddag" : "Godaften" }
const verbs: Record<string, string> = { ask: "Se og tillad", fb: "Svar", mail: "Læs", approve: "Gennemgå", bill: "Lav faktura", loc: "Udfyld", gap: "Find en", reports: "Se vagter" }
type Todo = Attention & { assign?: { id: string; name: string; why: string } }

function Action({ a }: { a: Todo }) {
  const main = a.tone === "bad" ? "ov-btn is-main" : "ov-btn"
  if (a.call) return <a href={`tel:${a.call.phone.replace(/[^\d+]/g, "")}`} className={main}>Ring til {a.call.name}</a>
  if (a.assign && a.jobId) return <form action={setShiftStaff}><input type="hidden" name="id" value={a.jobId} /><input type="hidden" name="employee_id" value={a.assign.id} /><input type="hidden" name="mode" value="add" /><input type="hidden" name="back" value="/admin" /><button type="submit" className={main}>Sæt {a.assign.name} på</button></form>
  if (a.entryId) return <form action={closeEntry}><input type="hidden" name="id" value={a.entryId} /><button type="submit" className={main} name="at" value={a.plannedEnd ? "planned" : "now"}>{a.plannedEnd ? `Tjek ud kl. ${formatTime(a.plannedEnd)}` : "Tjek ud nu"}</button></form>
  return <Link href={a.href} className={main}>{verbs[a.key.split("-")[0]] ?? "Åbn"}</Link>
}
const Line = ({ a }: { a: Todo }) => (
  <li><em className={`is-${a.tone}`}>{a.tone === "bad" ? "Haster" : a.tone === "warn" ? "Husk" : "Info"}</em><Link href={a.href}><strong>{a.title}</strong><small>{a.assign ? `${a.sub}. ${a.assign.name} passer bedst: ${a.assign.why}.` : a.sub}</small></Link><Action a={a} /></li>
)

export default async function AdminDashboard({ searchParams }: { searchParams: Promise<{ tildelt?: string; fejl?: string }> }) {
  const { org, fullName } = await requireRolePage(["admin"], "/admin")
  const sp = await searchParams
  const db = createAdminClient()
  const today = todayLocal(), week = mondayOf(today), now = Date.now()
  const at = (day: string) => copenhagenToIso(day, "00:00")!
  const quiet = (what: string) => (e: unknown) => { console.error(`[overblik] ${what}`, e); return null }

  const [attention, { shifts }, { staff }, entriesRes, invoicesRes, billable, insights, waitingRes, requestsRes, repliesRes, ai] = await Promise.all([
    loadAttention(org.id).catch(quiet("attention")),
    loadShifts(org.id, at(week), at(addDays(week, 7))),
    listStaff(org.id),
    db.from("time_entries").select("job_id, employee_id, check_in_at, check_out_at, break_min").eq("org_id", org.id).gte("check_in_at", at(week)).order("check_in_at", { ascending: false }).limit(1000),
    db.from("invoices").select("total, due_date").eq("org_id", org.id).eq("status", "sent").is("credit_of", null).limit(1000),
    loadBillable(org.id).catch(quiet("billable")),
    loadInsights(org.id, at(week)).catch(quiet("insights")),
    db.from("quotes").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("status", "sent"),
    db.from("contact_requests").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("status", "new"),
    db.from("email_messages").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("direction", "inbound").is("read_at", null),
    loadAiSettings(org.id),
  ])

  // What needs doing, with the best person for the shifts that lack someone.
  const todo: Todo[] = [...(attention ?? [])]
  const fresh = requestsRes.count ?? 0, unread = repliesRes.count ?? 0
  if (fresh) todo.push({ key: "mail-new", tone: "warn", title: fresh === 1 ? "1 ny henvendelse" : `${fresh} nye henvendelser`, sub: "Et hurtigt svar giver flere kunder", href: "/admin/mail" })
  if (unread) todo.push({ key: "mail-unread", tone: "warn", title: unread === 1 ? "1 ulæst svar fra en kunde" : `${unread} ulæste svar fra kunder`, sub: "Ligger i indbakken", href: "/admin/mail" })
  if (todo.some((a) => a.jobId)) {
    const needs = (await staffingNeeds(org.id, 7).catch(quiet("staffing"))) ?? []
    for (const a of todo) {
      const best = a.jobId ? needs.find((n) => n.id === a.jobId)?.suggestions[0] : undefined
      if (best && !best.warnings.length) a.assign = { id: best.id, name: best.name.split(" ")[0], why: best.reasons.slice(0, 2).join(" og ") }
    }
  }
  const order = { bad: 0, warn: 1, info: 2 }
  todo.sort((a, b) => order[a.tone] - order[b.tone])
  const urgent = todo.filter((a) => a.tone === "bad").length
  const shown = Math.max(4, urgent)

  const entries = entriesRes.data ?? []
  const names = new Map(staff.map((p) => [p.id, p.name.split(" ")[0]]))
  const board = buildDay(
    shifts.filter((s) => s.scheduled_start && dayKey(s.scheduled_start) === today).map((s) => ({ id: s.id, place: shiftName(s), start: s.scheduled_start!, end: s.scheduled_end, status: s.status, maxStaff: s.max_staff, employeeIds: s.employeeIds, onWay: Boolean(s.on_way_at) })),
    entries, names, today, now)

  const invoices = invoicesRes.data ?? []
  const owed = invoices.reduce((t, i) => t + Number(i.total), 0)
  const overdue = invoices.filter((i) => i.due_date && i.due_date < today).reduce((t, i) => t + Number(i.total), 0)
  const ready = (billable ?? []).filter((g) => g.visits.length)
  const worked = entries.reduce((t, e) => t + Math.max(0, ((e.check_out_at ? new Date(e.check_out_at).getTime() : now) - new Date(e.check_in_at).getTime()) / H - Number(e.break_min ?? 0) / 60), 0)
  const planned = shifts.filter((s) => s.status !== "cancelled" && s.scheduled_start && s.scheduled_end).reduce((t, s) => t + ((new Date(s.scheduled_end!).getTime() - new Date(s.scheduled_start!).getTime()) / H) * Math.max(1, s.employeeIds.length), 0)
  const score = insights ? summarize(insights.visits) : null
  const facts = [
    { name: "Arbejdstimer", value: num(worked), note: `af ${num(planned)} planlagt`, href: "/admin/timer" },
    { name: "Mødt til tiden", value: score && score.onTime !== null ? `${score.onTime} %` : "–", note: "", href: "/admin/noegletal" },
    { name: "Kundernes bedømmelse", value: score && score.rating !== null ? num(score.rating) : "–", note: score && score.rating !== null ? "af 5" : "", href: "/admin/kvalitet" },
    { name: "Tilbud uden svar", value: String(waitingRes.count ?? 0), note: "", href: "/admin/tilbud" },
  ]

  return (
    <main className="admin-shell ov">
      <AutoRefresh />
      <header className="ov-head">
        <div><p>{new Date().toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Copenhagen" })}</p><h1>{greeting()}{fullName ? `, ${fullName.split(" ")[0]}` : ""}. {attention ? urgentText(urgent) : ""}</h1></div>
        <details className="ov-new">
          <summary className="ov-btn is-main"><Plus aria-hidden="true" /> Opret</summary>
          <nav aria-label="Opret"><Link href="/admin/vagtplan?ny=1">Vagt</Link><Link href="/admin/steder">Sted</Link><Link href="/admin/kunder?ny=1">Kunde</Link><Link href="/admin/leads?ny=1">Lead</Link><Link href="/admin/tilbud">Tilbud</Link><Link href="/admin/fakturaer">Faktura</Link><Link href="/admin/brugere?ny=1#opret">Bruger</Link></nav>
        </details>
      </header>
      {sp.tildelt && <p className="admin-notice is-ok" role="status">{sp.tildelt}.</p>}
      {sp.fejl && <p className="admin-notice is-error" role="alert">{sp.fejl}</p>}
      <PushPrompt pushKey={vapidPublicKey()} why="Så får du besked med det samme, når en medarbejder ikke er mødt eller ikke kan tjekke ind." />

      <div className="ov-cols">
        <div>
          <section className="ov-todo" aria-label="Kræver handling">
            {attention === null ? <p className="ov-none">Listen kunne ikke hentes. Genindlæs siden.</p> : todo.length ? (
              <>
                <ul>{todo.slice(0, shown).map((a) => <Line key={a.key} a={a} />)}</ul>
                {todo.length > shown && <details><summary>{todo.length - shown} mere, som ikke haster</summary><ul>{todo.slice(shown).map((a) => <Line key={a.key} a={a} />)}</ul></details>}
              </>
            ) : <p className="ov-none">Der er ikke noget, du skal tage dig af lige nu.</p>}
          </section>

          <section>
            <div className="ov-title"><h2>I dag</h2><p>{board.total ? `${board.total} vagt${board.total === 1 ? "" : "er"}, ${board.checkedIn} i gang${board.missing ? `, ${board.missing} mangler folk` : ""}` : ""}</p></div>
            {board.total ? <DayTimeline board={board} hrefOf={(id) => `/admin/vagtplan?visning=tavle&dato=${today}&vagt=${id}#folk`} /> : <p className="ov-none is-box">Ingen vagter i dag. <Link href="/admin/vagtplan?ny=1">Opret en vagt</Link></p>}
            <Link href="/admin/vagtplan" className="ov-more">Hele vagtplanen</Link>
          </section>
        </div>

        <div>
          {ai.admin_on && <AskJarvis />}
          <section className="ov-money">
            <h2>Penge</h2>
            <p>Kunderne skylder</p>
            <Link href="/admin/fakturaer?vis=sent">{money(owed)}</Link>
            {overdue > 0 ? <p className="is-bad"><Link href="/admin/fakturaer?vis=overdue">{money(overdue)} er forfaldent</Link></p> : <p>Intet er forfaldent</p>}
            <div><span>{billable === null ? <strong>Besøg til fakturering kunne ikke hentes</strong> : ready.length ? <><strong>{money(ready.reduce((t, g) => t + g.subtotal, 0))} klar til faktura</strong><small>{ready.reduce((t, g) => t + g.visits.length, 0)} besøg, {ready.length} kunde{ready.length === 1 ? "" : "r"}, ekskl. moms</small></> : <><strong>Intet klar til faktura</strong><small>Udførte besøg med pris vises her</small></>}</span><Link href="/admin/fakturaer">{ready.length ? "Lav kladder" : "Fakturaer"}</Link></div>
          </section>
          <section className="ov-week">
            <h2>Denne uge</h2>
            {facts.map((f) => <Link key={f.name} href={f.href}><span>{f.name}</span><span><strong>{f.value}</strong> {f.note}</span></Link>)}
            <Link href="/admin/udvikling" className="ov-more">Se udvikling over tid</Link>
          </section>
        </div>
      </div>
    </main>
  )
}
