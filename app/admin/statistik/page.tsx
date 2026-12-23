import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { requireRolePage } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadTraffic, topSourcesOf, type TrafficRow } from "@/lib/backend/traffic"

export const dynamic = "force-dynamic"

const ranges = { "7": "7 dage", "30": "30 dage", "90": "90 dage" } as const

function Bars({ title, items, total }: { title: string; items: TrafficRow[]; total: number }) {
  return (
    <article className="admin-stat-card">
      <h2>{title}</h2>
      {items.length ? (
        <ol>
          {items.map(({ label, value }) => (
            <li key={label}>
              <span className="admin-stat-label" title={label}>{label}</span>
              <span className="admin-stat-bar"><i style={{ width: `${Math.max(4, (value / Math.max(1, total)) * 100)}%` }} /></span>
              <strong>{value}</strong>
            </li>
          ))}
        </ol>
      ) : <p>Ingen data endnu.</p>}
    </article>
  )
}

export default async function StatisticsPage({ searchParams }: { searchParams: Promise<{ dage?: string; side?: string }> }) {
  const { org } = await requireRolePage(["admin"], "/admin/statistik")
  const { dage, side } = await searchParams
  const { data: sites } = await createAdminClient().from("sites").select("id, name").eq("org_id", org.id).order("name")
  const siteId = side && (sites ?? []).some((s) => s.id === side) ? side : null
  const days = dage && dage in ranges ? Number(dage) : 30
  const t = await loadTraffic(org.id, days, siteId)
  const perDay = new Map(Array.from({ length: days }, (_, i) => new Date(Date.now() - (days - 1 - i) * 86400000).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" })).map((d) => [d, t.days[d]?.views ?? 0]))
  const maxDay = Math.max(1, ...perDay.values())

  return (
    <main className="admin-shell">
      <div className="admin-workspace">
        <Link href="/admin" className="admin-back"><ArrowLeft className="size-4" /> Tilbage til overblik</Link>
        <p className="admin-eyebrow">{org.name} / Statistik</p>
        {(sites?.length ?? 0) > 1 && <nav className="admin-tabs" aria-label="Hjemmeside"><Link href={`?dage=${days}`} aria-current={!siteId ? "page" : undefined}>Alle hjemmesider</Link>{sites!.map((s) => <Link key={s.id} href={`?dage=${days}&side=${s.id}`} aria-current={siteId === s.id ? "page" : undefined}>{s.name}</Link>)}</nav>}
        <div className="admin-workspace-heading">
          <div><h1>Besøgende</h1><p>Uden cookies. Én besøgende tælles én gang pr. dag.</p></div>
          <nav className="admin-tabs" aria-label="Periode">
            {Object.entries(ranges).map(([value, label]) => (
              <Link key={value} href={`?dage=${value}`} aria-current={Number(value) === days ? "page" : undefined}>{label}</Link>
            ))}
          </nav>
        </div>

        {t.failed ? (
          <div className="admin-empty-state" role="alert"><strong>!</strong><span>Statistikken kunne ikke hentes</span><p>Genindlæs siden om lidt.</p></div>
        ) : (
          <>
            <section className="admin-metrics" aria-label="Nøgletal">
              <article className="admin-metric"><strong>{t.today_visitors}</strong><span>Besøgende i dag</span></article>
              <article className="admin-metric"><strong>{t.visitors}</strong><span>Besøgende ({ranges[String(days) as keyof typeof ranges]})</span></article>
              <article className="admin-metric"><strong>{t.views}</strong><span>Sidevisninger</span></article>
            </section>

            <article className="admin-stat-card admin-stat-wide">
              <h2>Sidevisninger pr. dag</h2>
              <div className="admin-day-chart" role="img" aria-label={`Sidevisninger pr. dag de sidste ${days} dage`}>
                {[...perDay.entries()].map(([day, value]) => (
                  <span key={day} title={`${day}: ${value}`} style={{ height: `${Math.max(2, (value / maxDay) * 100)}%` }} />
                ))}
              </div>
            </article>

            <div className="admin-stat-grid">
              <Bars title="Mest besøgte sider" items={t.paths} total={t.views} />
              <Bars title="Hvor kommer de fra" items={topSourcesOf(t, 8)} total={t.views} />
              <Bars title="Byer" items={t.cities} total={t.views} />
              <Bars title="Enheder" items={t.devices} total={t.views} />
            </div>
          </>
        )}
      </div>
    </main>
  )
}
