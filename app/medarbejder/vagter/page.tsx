import Link from "next/link"
import { createAdminClient } from "@/lib/supabase/admin"
import { employeePortal } from "@/lib/portal"
import { loadShifts, type Shift } from "@/lib/backend/shifts"
import { addDays, copenhagenToIso, dayKey, formatDay, mondayOf, todayLocal, weekNumber } from "@/lib/time"
import { ClaimButton } from "@/components/employee-shift-actions"
import ShiftCard from "@/components/shift-card"
import CalendarSubscribe from "@/components/calendar-subscribe"
import { TakeOver } from "@/components/handover-actions"
import { calendarFeed } from "@/lib/backend/calendar"
import { computePayroll, loadEmployeePay, loadEntries, loadPayrollSettings, type PayLine } from "@/lib/backend/payroll"
import { kr } from "@/lib/backend/quotes"
import MonthCalendar, { monthGrid, validMonth, type DayMarks } from "@/components/month-calendar"

export const dynamic = "force-dynamic"
export const metadata = { title: "Vagter" }

export default async function EmployeeShifts({ searchParams }: { searchParams: Promise<{ vis?: string; md?: string; dag?: string }> }) {
  const p = await employeePortal("/medarbejder/vagter")
  const { vis: visRaw, md, dag } = await searchParams
  const vis = visRaw === "mine" || visRaw === "ledige" ? visRaw : "kalender"
  const { org, userId, preview } = p
  const today = todayLocal()
  const from = copenhagenToIso(today, "00:00")!
  const to = copenhagenToIso(addDays(today, 60), "00:00")!
  const db = createAdminClient()
  const [{ data: assignments }, { data: absences }, { data: handovers }] = await Promise.all([
    db.from("job_assignments").select("job_id").eq("org_id", org.id).eq("employee_id", userId),
    db.from("employee_absences").select("starts_on, ends_on, status").eq("org_id", org.id).eq("employee_id", userId).neq("status", "declined").gte("ends_on", today),
    db.from("shift_handovers").select("id, job_id, employee_id, target_employee_id").eq("org_id", org.id).eq("status", "open"),
  ])
  const offeredByOthers = new Map((handovers ?? []).filter((h) => h.employee_id !== userId && (!h.target_employee_id || h.target_employee_id === userId)).map((h) => [String(h.job_id), String(h.id)]))
  const askedMe = new Set((handovers ?? []).filter((h) => h.target_employee_id === userId && h.employee_id !== userId).map((h) => String(h.job_id)))
  const offeredByMe = new Set((handovers ?? []).filter((h) => h.employee_id === userId).map((h) => String(h.job_id)))
  const myIds = (assignments ?? []).map((a) => String(a.job_id))
  const list = vis === "ledige"
    ? [
        ...(offeredByOthers.size ? (await loadShifts(org.id, new Date().toISOString(), to, { onlyIds: [...offeredByOthers.keys()] })).shifts.filter((s) => !s.employeeIds.includes(userId)) : []),
        ...(await loadShifts(org.id, new Date().toISOString(), to, { onlyOpen: true })).shifts.filter((s) => !s.employeeIds.includes(userId) && s.employeeIds.length < s.max_staff && !offeredByOthers.has(s.id)),
      ].sort((a, b) => (a.scheduled_start ?? "").localeCompare(b.scheduled_start ?? ""))
    : vis === "mine" ? (await loadShifts(org.id, from, to, { onlyIds: myIds })).shifts.filter((s) => s.status !== "cancelled") : []
  // Calendar view: the month grid with my shifts, open shifts and absence; the tapped day is listed below.
  const sel = dag && /^\d{4}-\d{2}-\d{2}$/.test(dag) ? dag : today
  const month = validMonth(md, sel.slice(0, 7))
  const grid = monthGrid(month)
  const marks: Record<string, DayMarks> = {}
  let dayMine: Shift[] = []
  let dayOpen: Shift[] = []
  let monthCount = 0
  let monthHours = 0
  let earned: PayLine | undefined
  let earnedDay: PayLine | undefined
  let remainingHours = 0
  if (vis === "kalender") {
    const gFrom = copenhagenToIso(grid.start, "00:00")!
    const gTo = copenhagenToIso(grid.end, "00:00")!
    const nowIso = new Date().toISOString()
    const nextMonth = (() => { const d = new Date(`${month}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10) })()
    const [mineCal, openCal, offeredCal, settings, pay, monthEntries] = await Promise.all([
      loadShifts(org.id, gFrom, gTo, { onlyIds: myIds }),
      loadShifts(org.id, nowIso > gFrom ? nowIso : gFrom, gTo, { onlyOpen: true }),
      offeredByOthers.size ? loadShifts(org.id, nowIso > gFrom ? nowIso : gFrom, gTo, { onlyIds: [...offeredByOthers.keys()] }) : Promise.resolve({ shifts: [] as Shift[] }),
      loadPayrollSettings(org.id),
      loadEmployeePay(org.id),
      loadEntries(org.id, copenhagenToIso(`${month}-01`, "00:00")!, copenhagenToIso(nextMonth, "00:00")!),
    ])
    // Earned so far this month (estimate before tax, same rules as payroll) and for the tapped day.
    const worked = monthEntries.filter((e) => e.employee_id === userId && e.check_out_at)
    earned = computePayroll(worked, settings, pay)[0]
    earnedDay = computePayroll(worked.filter((e) => dayKey(e.check_in_at) === sel), settings, pay)[0]
    const mineList = mineCal.shifts.filter((s) => s.scheduled_start)
    const openList = [...offeredCal.shifts.filter((s) => s.scheduled_start && !s.employeeIds.includes(userId)), ...openCal.shifts.filter((s) => s.scheduled_start && !s.employeeIds.includes(userId) && s.employeeIds.length < s.max_staff && !offeredByOthers.has(s.id))]
    const mark = (d: string) => (marks[d] ??= { dots: [] })
    for (const s of mineList) mark(dayKey(s.scheduled_start!)).dots.push(s.status === "cancelled" ? "cancel" : s.status === "completed" ? "done" : "mine")
    for (const s of openList) mark(dayKey(s.scheduled_start!)).dots.push("open")
    for (const d of grid.days) if ((absences ?? []).some((a) => a.starts_on <= d && a.ends_on >= d)) mark(d).off = true
    dayMine = mineList.filter((s) => dayKey(s.scheduled_start!) === sel && s.status !== "cancelled")
    dayOpen = openList.filter((s) => dayKey(s.scheduled_start!) === sel)
    const inMonth = mineList.filter((s) => s.status !== "cancelled" && dayKey(s.scheduled_start!).slice(0, 7) === month)
    monthCount = inMonth.length
    remainingHours = inMonth.filter((x) => x.status === "scheduled" && new Date(x.scheduled_start!).getTime() > Date.now()).reduce((t, x) => t + (x.scheduled_end ? (new Date(x.scheduled_end).getTime() - new Date(x.scheduled_start!).getTime()) / 3600000 : 0), 0)
    monthHours = inMonth.reduce((t, x) => t + (x.scheduled_end ? (new Date(x.scheduled_end).getTime() - new Date(x.scheduled_start!).getTime()) / 3600000 : 0), 0)
  }
  const calHref = (m: string, d?: string) => `/medarbejder/vagter?md=${m}${d ? `&dag=${d}` : ""}`
  const weeks = new Map<string, Shift[]>()
  for (const s of vis === "kalender" ? [] : list) if (s.scheduled_start) { const w = mondayOf(dayKey(s.scheduled_start)); weeks.set(w, [...(weeks.get(w) ?? []), s]) }
  const off = (day: string) => (absences ?? []).some((a) => a.starts_on <= day && a.ends_on >= day)
  const feed = preview ? null : await calendarFeed(org.id, userId, "employee", null)
  const hours = list.reduce((s, x) => s + (x.scheduled_start && x.scheduled_end ? (new Date(x.scheduled_end).getTime() - new Date(x.scheduled_start).getTime()) / 3600000 : 0), 0)

  return (
    <main className="pt-page">
      <header className="pt-head"><h1>Vagter</h1><p>{vis === "kalender" ? `${monthCount} vagter · ca. ${Math.round(monthHours)} timer denne måned` : vis === "ledige" ? `${list.length} ledige vagter de næste 60 dage` : `${list.length} vagter · ca. ${Math.round(hours)} timer de næste 60 dage`}</p></header>
      <nav className="pt-seg" aria-label="Visning">
        <Link href="/medarbejder/vagter" aria-current={vis === "kalender" ? "page" : undefined}>Kalender</Link>
        <Link href="?vis=mine" aria-current={vis === "mine" ? "page" : undefined}>Liste</Link>
        <Link href="?vis=ledige" aria-current={vis === "ledige" ? "page" : undefined}>Ledige vagter</Link>
      </nav>
      {vis === "kalender" && (
        <>
          <section className="pt-card">
            <MonthCalendar month={month} today={today} selected={sel} marks={marks} href={calHref} legend={[{ cls: "", label: "Min vagt" }, { cls: "is-done", label: "Udført" }, { cls: "is-open", label: "Ledig vagt" }]} />
            <p className="mc-pay" style={{ margin: "10px 0 0" }}>
              <span>Arbejdet: <strong>{(earned?.hours ?? 0).toLocaleString("da-DK", { maximumFractionDigits: 1 })} t</strong></span>
              <span>Optjent: <strong>{earned ? kr(earned.gross).replace(/,\d\d kr\.$/, " kr.") : "0 kr."}</strong> før skat</span>
              <span>Planlagt resten af måneden: <strong>{Math.round(remainingHours * 10) / 10} t</strong></span>
              <Link href="/medarbejder/timer" className="pt-link">Se timer</Link>
            </p>
          </section>
          <section className="pt-section" id="dag">
            <h2 style={{ textTransform: "capitalize" }}>{new Date(`${sel}T12:00:00Z`).toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}{off(sel) ? <span className="pt-pill s-cancelled" style={{ marginLeft: 8 }}>Fravær</span> : null}</h2>
            {earnedDay && <p className="mc-pay">Arbejdet denne dag: <strong>{earnedDay.hours.toLocaleString("da-DK", { maximumFractionDigits: 2 })} t</strong> · ca. <strong>{kr(earnedDay.gross).replace(/,\d\d kr\.$/, " kr.")}</strong> før skat{earnedDay.km ? ` · ${Math.round(earnedDay.km)} km` : ""}</p>}
            <div className="pt-pairs">
              {dayMine.map((s) => <ShiftCard key={s.id} shift={s} href={`/medarbejder/vagt/${s.id}`}>{offeredByMe.has(s.id) && <span className="pt-pill a-pending">Sat til overtagelse</span>}</ShiftCard>)}
              {dayOpen.map((s) => (
                <ShiftCard key={s.id} shift={s} href={`/medarbejder/vagt/${s.id}`} hideAccess>
                  {!preview && <div className="pt-actions">{offeredByOthers.has(s.id) ? <><span className="pt-pill a-pending">{askedMe.has(s.id) ? "Du er spurgt direkte" : "Kollega søger afløser"}</span><TakeOver handoverId={offeredByOthers.get(s.id)!} /></> : <><ClaimButton jobId={s.id} /><span className="pt-muted">Ledig vagt</span></>}</div>}
                </ShiftCard>
              ))}
            </div>
            {!dayMine.length && !dayOpen.length && <p className="pt-empty">Ingen vagter denne dag. Tryk på en dag med en prik for at se vagten.</p>}
          </section>
        </>
      )}
      <div className="pt-cta"><CalendarSubscribe feed={feed} label="Vagter i min kalender" /><Link href="/medarbejder/rute" className="field-btn">Dagens rute</Link></div>
      {[...weeks.entries()].map(([w, shifts]) => (
        <section key={w} className="pt-section">
          <h2>Uge {weekNumber(w)} <small>{new Date(`${w}T12:00:00Z`).toLocaleDateString("da-DK", { day: "numeric", month: "short", timeZone: "UTC" })}–{new Date(`${addDays(w, 6)}T12:00:00Z`).toLocaleDateString("da-DK", { day: "numeric", month: "short", timeZone: "UTC" })}</small></h2>
          <div className="pt-pairs">
            {shifts.map((s) => (
              <div key={s.id} className="pt-dayblock">
                <p className="pt-day">{formatDay(s.scheduled_start!)}{off(dayKey(s.scheduled_start!)) ? <span className="pt-pill s-cancelled">Fravær</span> : null}</p>
                <ShiftCard shift={s} href={`/medarbejder/vagt/${s.id}`} hideAccess={vis === "ledige"}>
                  {offeredByMe.has(s.id) && vis !== "ledige" && <span className="pt-pill a-pending">Sat til overtagelse</span>}
                  {vis === "ledige" && offeredByOthers.has(s.id) && !preview && <div className="pt-actions"><span className="pt-pill a-pending">{askedMe.has(s.id) ? "Du er spurgt direkte" : "Kollega søger afløser"}</span><TakeOver handoverId={offeredByOthers.get(s.id)!} /></div>}
                  {vis === "ledige" && !offeredByOthers.has(s.id) && !preview && <div className="pt-actions"><ClaimButton jobId={s.id} /><span className="pt-muted">{s.max_staff - s.employeeIds.length} ledig{s.max_staff - s.employeeIds.length === 1 ? "" : "e"} plads{s.max_staff - s.employeeIds.length === 1 ? "" : "er"}</span></div>}
                </ShiftCard>
              </div>
            ))}
          </div>
        </section>
      ))}
      {vis !== "kalender" && !list.length && <p className="pt-empty">{vis === "ledige" ? "Der er ingen ledige vagter lige nu." : <>Du har ingen vagter de næste 60 dage. <Link href="?vis=ledige">Se ledige vagter</Link></>}</p>}
    </main>
  )
}
