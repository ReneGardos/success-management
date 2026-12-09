import Link from "next/link"
import { Camera, Check, ChevronRight, ClipboardList, Star } from "lucide-react"
import { employeePortal } from "@/lib/portal"
import { missingReports, myReports } from "@/lib/backend/reports"
import { formatDay, formatTime } from "@/lib/time"

export const dynamic = "force-dynamic"
export const metadata = { title: "Rapporter" }

export default async function EmployeeReports() {
  const p = await employeePortal("/medarbejder/rapporter")
  const [missing, reports] = await Promise.all([missingReports(p.org.id, p.userId), myReports(p.org.id, p.userId)])
  const sent = reports.filter((r) => r.status === "submitted")
  const drafts = reports.filter((r) => r.status === "draft" && r.jobId && !missing.some((m) => m.jobId === r.jobId))
  const tasks = sent.reduce((a, r) => [a[0] + r.done, a[1] + r.total], [0, 0])
  const rated = sent.filter((r) => r.rating)
  const avg = rated.length ? rated.reduce((s, r) => s + Number(r.rating), 0) / rated.length : 0

  return (
    <main className="pt-page">
      <header className="pt-head"><h1>Rapporter</h1><p>Tjeklisten for hver vagt: hvad du har været igennem, bemærkninger og billeder.</p></header>
      <div className="pt-kpis">
        <div className={missing.length ? "is-warn" : ""}><small>Mangler</small><strong>{missing.length}</strong><em>{missing.length ? "udfyld dem herunder" : "alt er sendt"}</em></div>
        <div><small>Sendt</small><strong>{sent.length}</strong><em>seneste rapporter</em></div>
        <div><small>Opgaver udført</small><strong>{tasks[1] ? `${Math.round((tasks[0] / tasks[1]) * 100)}%` : "–"}</strong><em>{tasks[0]} af {tasks[1]}</em></div>
        <div><small>Kundernes stjerner</small><strong>{avg ? `${avg.toFixed(1).replace(".", ",")} ★` : "–"}</strong><em>{rated.length} bedømt</em></div>
      </div>

      {missing.length > 0 && (
        <section className="pt-card pt-warn">
          <h2>Mangler rapport</h2>
          <ul className="pt-mini">
            {missing.map((m) => (
              <li key={m.jobId}>
                <Link href={`/medarbejder/rapport/${m.jobId}`}><strong>{m.place}</strong><small style={{ textTransform: "capitalize" }}>{formatDay(m.when)} kl. {formatTime(m.when)}{m.started ? " · påbegyndt" : ""}</small></Link>
                <b><Link href={`/medarbejder/rapport/${m.jobId}`} className="pt-link">{m.started ? "Fortsæt" : "Udfyld nu"} <ChevronRight className="size-4 inline" /></Link></b>
              </li>
            ))}
          </ul>
        </section>
      )}

      {drafts.length > 0 && (
        <section className="pt-card">
          <h2>Kladder</h2>
          <ul className="pt-mini">
            {drafts.map((r) => (
              <li key={r.id}>
                <Link href={`/medarbejder/rapport/${r.jobId}`}><strong>{r.place}</strong><small style={{ textTransform: "capitalize" }}>{formatDay(r.when)} · {r.done}/{r.total} krydset af</small></Link>
                <b><span className="pt-pill a-pending">Ikke sendt</span></b>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="pt-card">
        <h2><ClipboardList className="size-4 inline" /> Sendte rapporter</h2>
        <ul className="pt-mini">
          {sent.map((r) => (
            <li key={r.id}>
              {r.jobId ? (
                <Link href={`/medarbejder/rapport/${r.jobId}`}>
                  <strong>{r.place}</strong>
                  <small style={{ textTransform: "capitalize" }}>{formatDay(r.when)}{r.photos ? <> · <Camera className="size-3 inline" /> {r.photos}</> : null}{r.note ? ` · ${r.note.slice(0, 60)}${r.note.length > 60 ? "…" : ""}` : ""}</small>
                  <span className="rp-bar"><i style={{ width: `${r.total ? Math.round((r.done / r.total) * 100) : 0}%` }} /></span>
                </Link>
              ) : <span><strong>{r.place}</strong><small style={{ textTransform: "capitalize" }}>{formatDay(r.when)} · vagten er slettet</small></span>}
              <b>{r.rating ? <span aria-label={`${r.rating} stjerner`}><Star className="size-4 inline" /> {r.rating}</span> : null}<span><Check className="size-4 inline" /> {r.done}/{r.total}</span></b>
            </li>
          ))}
          {!sent.length && <li className="pt-empty">Du har ikke sendt nogen rapporter endnu. Åbn en vagt, og tryk “Åbn tjekliste og rapport”.</li>}
        </ul>
      </section>
      <p className="pt-muted">Du finder også tjeklisten på hver vagt under <Link href="/medarbejder/vagter" className="pt-link">Vagter</Link>.</p>
    </main>
  )
}
