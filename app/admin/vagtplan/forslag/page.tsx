import Link from "next/link"
import { ArrowLeft, Plus } from "lucide-react"
import { requireRolePage } from "@/lib/auth-guard"
import { staffingNeeds, type ShiftNeed } from "@/lib/backend/staffing"
import { formatDay, formatTime } from "@/lib/time"
import { setShiftStaff } from "../actions"

export const dynamic = "force-dynamic"
export const metadata = { title: "Forslag til bemanding" }
const here = "/admin/vagtplan/forslag"

export default async function StaffingPage({ searchParams }: { searchParams: Promise<{ tildelt?: string; fejl?: string }> }) {
  const { org } = await requireRolePage(["admin"], here)
  const sp = await searchParams
  const needs = await staffingNeeds(org.id).catch((e): ShiftNeed[] | null => { console.error("[staffing]", e); return null })
  return (
    <main className="admin-shell crm">
      <Link href="/admin/vagtplan" className="crm-back"><ArrowLeft className="size-4" /> Vagtplan</Link>
      <header className="crm-head"><div><h1>Forslag til bemanding</h1><p className="crm-head-sub">Vagter de næste 14 dage, der mangler folk. Den øverste passer bedst. Medarbejderen får besked, når du trykker.</p></div></header>
      {sp.tildelt && <p className="admin-notice is-ok" role="status">{sp.tildelt}.</p>}
      {sp.fejl && <p className="admin-notice is-error" role="alert">{sp.fejl}</p>}
      {needs === null ? <p className="admin-notice is-error" role="alert">Forslagene kunne ikke hentes. Genindlæs siden.</p>
        : !needs.length ? <p className="crm-empty">Alle vagter de næste 14 dage er bemandet.</p>
        : needs.slice(0, 40).map((n) => (
          <article key={n.id} className="crm-card" style={{ marginBottom: 14 }}>
            <header className="crm-card-head"><div><h2><Link href={`/admin/vagtplan?visning=tavle&dato=${new Date(n.start).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" })}&vagt=${n.id}#folk`}>{n.name}</Link></h2><p>{formatDay(n.start)} kl. {formatTime(n.start)}{n.end ? `–${formatTime(n.end)}` : ""} · mangler {n.missing}</p></div></header>
            {n.suggestions.length ? (
              <ul className="crm-list">
                {n.suggestions.map((x) => (
                  <li key={x.id}>
                    <span><strong>{x.name}</strong><br /><small>{x.reasons.join(" · ")}</small>{x.warnings.length > 0 && <><br /><small className="is-warn">Obs: {x.warnings.join(" · ")}</small></>}</span>
                    <form action={setShiftStaff}><input type="hidden" name="id" value={n.id} /><input type="hidden" name="employee_id" value={x.id} /><input type="hidden" name="mode" value="add" /><input type="hidden" name="back" value={here} /><button type="submit" className="crm-btn"><Plus className="size-4" /> Sæt på</button></form>
                  </li>
                ))}
              </ul>
            ) : <p className="crm-empty">Ingen er ledige på det tidspunkt.</p>}
          </article>
        ))}
    </main>
  )
}
