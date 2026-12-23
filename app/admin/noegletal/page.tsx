import Link from "next/link"
import { Download } from "lucide-react"
import { requireRolePage } from "@/lib/auth-guard"
import { listStaff } from "@/lib/backend/staff"
import { loadInsights } from "@/lib/backend/insights"
import { groupVisits, ON_TIME_MIN, skippedTasks, summarize, type Summary, type Visit } from "@/lib/insights"
import { AreaChart, HBars } from "@/components/charts"
import { addDays, copenhagenToIso, dayKey, mondayOf, todayLocal, weekNumber } from "@/lib/time"

export const dynamic = "force-dynamic"
export const metadata = { title: "Nøgletal" }

const p100 = (v: number | null) => (v === null ? "–" : `${v} %`)
const hours = (v: number) => `${v.toLocaleString("da-DK", { maximumFractionDigits: 1 })} t`
const signed = (v: number | null) => (v === null ? "–" : `${v > 0 ? "+" : ""}${v} %`)
const day = (iso: string) => new Date(iso).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short" })

export default async function KeyFigures({ searchParams }: { searchParams: Promise<{ dage?: string }> }) {
  const { org } = await requireRolePage(["admin"], "/admin/noegletal")
  const sp = await searchParams
  const days = ["7", "30", "90"].includes(sp.dage ?? "") ? Number(sp.dage) : 30
  const today = todayLocal()
  const from = copenhagenToIso(addDays(today, -(days - 1)), "00:00")!
  const before = copenhagenToIso(addDays(today, -(2 * days - 1)), "00:00")!
  const [now, prev, { staff }] = await Promise.all([loadInsights(org.id, from), loadInsights(org.id, before, from), listStaff(org.id)])
  const names = new Map(staff.map((s) => [s.id, s.name]))
  const s = summarize(now.visits), b = summarize(prev.visits)
  const was = (v: string) => (b.visits ? `Før: ${v}` : "Ingen data før")

  const places = [...groupVisits(now.visits, (v) => [v.locationId ?? "none"])].map(([id, v]) => ({ id, name: v[0].place, s: summarize(v) })).sort((x, y) => y.s.missed - x.s.missed || (x.s.tasks ?? 101) - (y.s.tasks ?? 101))
  const people = [...groupVisits(now.visits, (v) => v.employees)].map(([id, v]) => ({ id, name: names.get(id) ?? "Tidligere medarbejder", s: summarize(v) })).sort((x, y) => x.name.localeCompare(y.name, "da"))
  const weeks = [...groupVisits(now.visits, (v) => [mondayOf(dayKey(v.start))])].sort((x, y) => x[0].localeCompare(y[0])).map(([w, v]) => ({ w, s: summarize(v) })).filter((x) => x.s.onTime !== null && x.s.tasks !== null)
  const skipped = skippedTasks(now.items).slice(0, 8)
  const odd = now.visits.filter((v) => v.state === "missed" || v.gps === "far" || v.gps === "none" || v.skipped || v.autoClosed || (v.delayMin ?? 0) > 15).slice(0, 25)
  const why = (v: Visit) => [
    v.state === "missed" ? "Ingen check-in" : "",
    (v.delayMin ?? 0) > ON_TIME_MIN ? `${v.delayMin} min forsinket` : "",
    v.gps === "far" ? `Langt fra stedet${v.reason ? ` (${v.reason})` : ""}` : v.gps === "none" ? `Uden GPS${v.reason ? ` (${v.reason})` : ""}` : "",
    v.skipped ? `Uden tjekliste (${v.skipped})` : "",
    v.autoClosed ? "Glemte at tjekke ud" : "",
  ].filter(Boolean).join(" · ")

  const kpis: { label: string; value: string; sub: string; warn?: boolean }[] = [
    { label: "Besøg gennemført", value: `${s.attended} af ${s.visits}`, sub: s.missed ? `${s.missed} uden check-in` : was(`${b.attended} af ${b.visits}`), warn: s.missed > 0 },
    { label: "Mødt til tiden", value: p100(s.onTime), sub: s.avgDelay === null ? `Senest ${ON_TIME_MIN} min efter start` : `Gennemsnitlig forsinkelse ${s.avgDelay} min`, warn: s.onTime !== null && s.onTime < 80 },
    { label: "Tjekket ind på stedet", value: p100(s.gpsOk), sub: was(p100(b.gpsOk)), warn: s.gpsOk !== null && s.gpsOk < 80 },
    { label: "Opgaver udført", value: p100(s.tasks), sub: was(p100(b.tasks)), warn: s.tasks !== null && s.tasks < 90 },
    { label: "Timer brugt", value: hours(s.actualH), sub: `Planlagt ${hours(s.plannedH)} (${signed(s.variance)})`, warn: (s.variance ?? 0) > 10 },
    { label: "Besøg med rapport", value: p100(s.reports), sub: s.skipped ? `${s.skipped} uden tjekliste` : was(p100(b.reports)), warn: s.reports !== null && s.reports < 90 },
    { label: "Kundernes bedømmelse", value: s.rating === null ? "–" : `${s.rating.toFixed(1).replace(".", ",")} af 5`, sub: `${s.rated} bedømte besøg` },
    { label: "Glemte check-ud", value: String(s.autoClosed), sub: was(String(b.autoClosed)), warn: s.autoClosed > 0 },
  ]

  const table = (rows: { id: string; name: string; s: Summary }[], first: string, href?: (id: string) => string | null) => (
    <div className="ng-scroll">
      <table className="crm-table">
        <thead><tr><th>{first}</th><th className="num">Besøg</th><th className="num">Uden check-in</th><th className="num">Til tiden</th><th className="num">På stedet</th><th className="num">Opgaver</th><th className="num">Timer / plan</th><th className="num">Bedømmelse</th></tr></thead>
        <tbody>{rows.map((r) => { const link = href?.(r.id); return (
          <tr key={r.id}>
            <td>{link ? <Link href={link}>{r.name}</Link> : r.name}</td>
            <td className="num">{r.s.visits}</td>
            <td className={`num${r.s.missed ? " ng-bad" : ""}`}>{r.s.missed}</td>
            <td className="num">{p100(r.s.onTime)}</td>
            <td className="num">{p100(r.s.gpsOk)}</td>
            <td className="num">{p100(r.s.tasks)}</td>
            <td className={`num${(r.s.variance ?? 0) > 10 ? " ng-bad" : ""}`}>{r.s.plannedH ? `${hours(r.s.actualH)} / ${hours(r.s.plannedH)}` : "–"}</td>
            <td className="num">{r.s.rating === null ? "–" : r.s.rating.toFixed(1).replace(".", ",")}</td>
          </tr>
        ) })}</tbody>
      </table>
    </div>
  )

  return (
    <main className="admin-shell crm pg">
      <header className="crm-head">
        <div><h1>Nøgletal</h1><p className="crm-head-sub">Fremmøde, tid, opgaver og kundernes bedømmelse, målt på jeres check-ins og rapporter.</p></div>
        <div className="crm-inline">
          <nav className="crm-tabs" aria-label="Periode">{[7, 30, 90].map((d) => <Link key={d} href={`/admin/noegletal?dage=${d}`} aria-current={d === days ? "page" : undefined}>{d} dage</Link>)}</nav>
          <a href={`/api/admin/noegletal-csv?dage=${days}`} className="crm-btn"><Download className="size-4" /> Hent alle data</a>
        </div>
      </header>

      {!s.visits ? <p className="admin-notice">Der har ikke været planlagte besøg i perioden, så der er ikke noget at måle endnu.</p> : (
        <>
          <section className="crm-kpis" aria-label="Nøgletal">
            {kpis.map((k) => <div key={k.label} className="crm-kpi"><div className="crm-kpi-top"><span>{k.label}</span></div><div className="crm-kpi-row"><strong className={k.warn ? "is-warn" : ""}>{k.value}</strong></div><em>{k.sub}</em></div>)}
          </section>

          <div className="crm-pairs">
            <article className="crm-card">
              <header className="crm-card-head"><div><h2>Udvikling pr. uge</h2><p><span style={{ color: org.color_primary }}>●</span> Mødt til tiden &nbsp; <span style={{ color: "#B54708" }}>●</span> Opgaver udført (procent)</p></div></header>
              {weeks.length > 1
                ? <AreaChart id="ng" labels={weeks.map((x) => `Uge ${weekNumber(x.w)}`)} series={[{ name: "Mødt til tiden", color: org.color_primary, values: weeks.map((x) => x.s.onTime ?? 0) }, { name: "Opgaver udført", color: "#B54708", values: weeks.map((x) => x.s.tasks ?? 0) }]} />
                : <p className="crm-empty">Udviklingen vises, når der er check-ins og rapporter fra mindst to uger.</p>}
            </article>
            <article className="crm-card">
              <header className="crm-card-head"><div><h2>Opgaver, der oftest ikke bliver lavet</h2></div></header>
              {skipped.length ? <HBars color={org.color_primary} rows={skipped.map((x) => ({ label: `${x.label} – ${x.why}`, value: x.missed, hint: `${x.missed} af ${x.total}` }))} /> : <p className="crm-empty">{now.items.length ? "Alle opgaver i rapporterne er udført." : "Der er ingen rapporter i perioden endnu."}</p>}
            </article>
          </div>

          <article className="crm-card crm-card-flush" style={{ marginTop: 14 }}>
            <header className="crm-card-head crm-pad"><div><h2>Pr. sted</h2></div></header>
            {table(places, "Sted", (id) => (id === "none" ? null : `/admin/steder/${id}`))}
          </article>
          <article className="crm-card crm-card-flush" style={{ marginTop: 14 }}>
            <header className="crm-card-head crm-pad"><div><h2>Pr. medarbejder</h2><p>Besøg med flere på vagten tæller med hos hver af dem.</p></div></header>
            {table(people, "Medarbejder")}
          </article>
          <article className="crm-card" style={{ marginTop: 14 }}>
            <header className="crm-card-head"><div><h2>Besøg at se nærmere på</h2></div></header>
            {odd.length ? <ul className="crm-list">{odd.map((v) => <li key={v.id}><span><Link href={`/admin/vagtplan?vagt=${v.id}&dato=${dayKey(v.start)}`}>{v.place}</Link><br /><small>{day(v.start)} · {v.employees.map((e) => names.get(e)?.split(" ")[0] ?? "?").join(", ") || "Ingen på vagten"}</small></span><small>{why(v)}</small></li>)}</ul> : <p className="crm-empty">Ingen afvigelser i perioden.</p>}
          </article>
          <p className="admin-form-hint" style={{ marginTop: 14 }}>Tallene bygger på medarbejdernes tid og placering. Medarbejderne skal vide, at oplysningerne indsamles, og hvad de bruges til.</p>
        </>
      )}
    </main>
  )
}
