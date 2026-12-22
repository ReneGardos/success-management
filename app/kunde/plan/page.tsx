import Link from "next/link"
import { MapPin, MessageSquareText } from "lucide-react"
import { createAdminClient } from "@/lib/supabase/admin"
import { customerPortal } from "@/lib/portal"

export const dynamic = "force-dynamic"
export const metadata = { title: "Rengøringsplan" }

type Row = { task_id: string | null; label: string; done: boolean; report: { created_at: string; location_id: string } }

/** What we do at the customer's locations, room by room, and when each task was last done. */
export default async function CustomerPlan() {
  const p = await customerPortal("/kunde/plan")
  const db = createAdminClient()
  const locs = p.locIds.length ? p.locIds : ["00000000-0000-0000-0000-000000000000"]
  const since = new Date(Date.now() - 90 * 86400000).toISOString()
  const [{ data: tasks }, { data: items }] = await Promise.all([
    db.from("location_tasks").select("id, location_id, label, area, position").eq("org_id", p.org.id).in("location_id", locs).eq("active", true).order("position").limit(1000),
    db.from("cleaning_report_items").select("task_id, label, done, report:cleaning_reports!inner(created_at, location_id, status, customer_visible)").eq("org_id", p.org.id).eq("done", true).in("report.location_id", locs).eq("report.status", "submitted").eq("report.customer_visible", true).gte("report.created_at", since).order("id", { ascending: false }).limit(1000),
  ])
  const last = new Map<string, string>()
  for (const r of (items ?? []) as unknown as Row[]) {
    for (const key of [r.task_id, `${r.report.location_id}|${r.label.toLowerCase()}`]) if (key && (last.get(key) ?? "") < r.report.created_at) last.set(key, r.report.created_at)
  }
  const when = (iso: string | undefined) => (iso ? `Sidst ${new Date(iso).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", day: "numeric", month: "short" })}` : "")
  const withTasks = p.locations.filter((l) => (tasks ?? []).some((t) => t.location_id === l.id))
  return (
    <main className="pt-page">
      <header className="pt-head"><h1>Rengøringsplan</h1><p>Det gør vi hos jer ved hvert besøg.</p></header>
      {withTasks.map((l) => {
        const areas = new Map<string, NonNullable<typeof tasks>>()
        for (const t of (tasks ?? []).filter((x) => x.location_id === l.id)) areas.set(t.area || "Opgaver", [...(areas.get(t.area || "Opgaver") ?? []), t])
        return (
          <section key={l.id} className="pt-section">
            {p.locations.length > 1 && <h2><MapPin className="size-4 inline" /> {l.name}</h2>}
            {[...areas].map(([area, list]) => (
              <div key={area} className="pt-card">
                <h2>{area}</h2>
                <ul className="pl-list">{list.map((t) => <li key={t.id}><span>{t.label}</span><small>{when(last.get(String(t.id)) ?? last.get(`${l.id}|${String(t.label).toLowerCase()}`))}</small></li>)}</ul>
              </div>
            ))}
          </section>
        )
      })}
      {!withTasks.length && <p className="pt-empty">Planen for jeres rengøring er ikke lagt ind endnu. Skriv til os, hvis I vil have den tilsendt.</p>}
      <Link href="/kunde/feedback" className="field-btn" style={{ textDecoration: "none", color: "inherit" }}><MessageSquareText className="size-5" /> Foreslå en ændring</Link>
    </main>
  )
}
