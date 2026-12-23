import Link from "next/link"
import { ChevronRight, MapPin, Plus, Search } from "lucide-react"
import { requireRolePage } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadLocations } from "@/lib/backend/shifts"
import { missingOn } from "@/lib/location-status"
import AddLocation from "@/components/add-location"
import LocationFields from "@/components/location-fields"
import LocationsMap from "@/components/locations-map"
import { standardChecklists } from "@/lib/standard-checklists"
import { cadastreConfigured } from "@/lib/backend/ground"
import { saveLocation } from "./actions"

export const dynamic = "force-dynamic"
export const metadata = { title: "Steder" }

export default async function LocationsPage({ searchParams }: { searchParams: Promise<{ fejl?: string; vis?: string; q?: string }> }) {
  const { org } = await requireRolePage(["admin"], "/admin/steder")
  const { fejl, vis = "aktive", q = "" } = await searchParams
  const db = createAdminClient()
  const [{ locations, error }, { data: taskRows }, { data: customerRows }] = await Promise.all([
    loadLocations(org.id, false),
    db.from("location_tasks").select("location_id").eq("org_id", org.id).eq("active", true).limit(5000),
    db.from("customers").select("id, name, company, contact_name, phone").eq("org_id", org.id).order("name").limit(1000),
  ])
  const customers = (customerRows ?? []).map((c) => ({ id: String(c.id), label: (c.company as string | null) || String(c.name) }))
  const customerName = new Map(customers.map((c) => [c.id, c.label]))
  const withTasks = new Set((taskRows ?? []).map((t) => String(t.location_id)))

  const all = locations.map((l) => ({ ...l, missing: missingOn(l, withTasks.has(l.id)), customer: l.customer_id ? customerName.get(l.customer_id) ?? null : null }))
  const active = all.filter((l) => l.active)
  const lists = { aktive: active, mangler: active.filter((l) => l.missing.length), alle: all }
  const chosen = vis === "mangler" || vis === "alle" ? vis : "aktive"
  const word = q.trim().toLocaleLowerCase("da")
  const shown = word ? all.filter((l) => `${l.name} ${l.address} ${l.customer ?? ""}`.toLocaleLowerCase("da").includes(word)) : lists[chosen]
  const dots = shown.filter((l) => l.lat !== null && l.lng !== null).map((l) => ({ id: l.id, name: l.name, lat: l.lat!, lng: l.lng! }))
  const lacking = lists.mangler.length

  return (
    <main className="admin-shell crm pg">
      <header className="crm-head"><div><h1>Steder</h1><p className="crm-head-sub">{active.length} {active.length === 1 ? "aktivt sted" : "aktive steder"}. {lacking ? `${lacking} mangler oplysninger.` : active.length ? "Alle er klar til vagter." : ""}</p></div></header>

      {fejl && <p className="admin-notice is-error" role="alert">{fejl}</p>}
      {error && <p className="admin-notice is-error" role="alert">{error}</p>}

      <AddLocation
        customers={(customerRows ?? []).map((c) => ({ id: String(c.id), label: (c.company as string | null) || String(c.name), contact: (c.contact_name as string | null) ?? null, phone: (c.phone as string | null) ?? null }))}
        checklists={standardChecklists.map((c) => ({ key: c.key, name: c.name, count: c.items.length }))}
      />
      <details className="pg-fold" id="uden-opslag">
        <summary><Plus aria-hidden="true" /> Opret uden adresseopslag</summary>
        <form action={saveLocation}><LocationFields customers={customers} /></form>
      </details>

      <div className="pg-bar">
        <nav className="crm-tabs" aria-label="Filter">
          {([["aktive", "Aktive"], ["mangler", "Mangler noget"], ["alle", "Alle"]] as const).map(([v, l]) => <Link key={v} href={`?vis=${v}`} aria-current={!word && chosen === v ? "page" : undefined}>{l}<span>{lists[v].length}</span></Link>)}
        </nav>
        <form method="get" className="pg-find" role="search"><Search aria-hidden="true" /><input type="search" name="q" defaultValue={q} placeholder="Find sted, adresse eller kunde" aria-label="Find sted" /></form>
      </div>
      {word && <p className="pg-hits">{shown.length} {shown.length === 1 ? "sted" : "steder"} passer på “{q.trim()}”. <Link href="/admin/steder">Vis alle</Link></p>}

      {shown.length ? (
        <ul className="pg-rows">
          {shown.map((l) => (
            <li key={l.id}>
              <Link href={`/admin/steder/${l.id}`}>
                <span><strong>{l.name}{l.active ? "" : " (inaktiv)"}</strong><small>{l.address}{l.customer && l.customer !== l.name ? ` · ${l.customer}` : ""}</small></span>
                {l.missing.length ? <em>Mangler {l.missing.join(", ")}</em> : <em className="is-ok">Klar</em>}
                <ChevronRight aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="pg-none">{word ? "Ingen steder passer på søgningen." : chosen === "mangler" ? "Ingen steder mangler noget." : "Ingen steder endnu. Skriv jeres første adresse i feltet ovenfor."}</p>}

      {dots.length > 1 && <details className="pg-fold"><summary><MapPin aria-hidden="true" /> Vis på kort</summary><LocationsMap dots={dots} /></details>}
      {!cadastreConfigured() && <p className="crm-note">Matriklen er ikke slået til, så grund, areal og bygningsdata mangler, og der bruges bygningens omrids. Læg en gratis nøgle fra Datafordeleren ind i Vercel som DATAFORDELER_API_KEY.</p>}
    </main>
  )
}
