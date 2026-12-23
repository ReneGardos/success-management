import { MapPin, Plus } from "lucide-react"
import { requireRolePage } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadLocations } from "@/lib/backend/shifts"
import { mapsLink } from "@/lib/geo"
import UseMyPosition from "@/components/use-my-position"
import GeofenceMap from "@/components/geofence-map"
import AddLocation from "@/components/add-location"
import LocationsMap from "@/components/locations-map"
import { standardChecklists } from "@/lib/standard-checklists"
import { cadastreConfigured } from "@/lib/backend/ground"
import { saveLocation, toggleLocation } from "./actions"

export const dynamic = "force-dynamic"

type CustomerOption = { id: string; label: string }

function LocationFields({ location, customers }: { location?: Awaited<ReturnType<typeof loadLocations>>["locations"][number]; customers: CustomerOption[] }) {
  return (
    <div className="admin-form-grid">
      {location && <input type="hidden" name="id" value={location.id} />}
      <label>Navn *<input name="name" required defaultValue={location?.name} placeholder="Fx Nordic Tech – kontor" /></label>
      <label>Adresse *<input name="address" required defaultValue={location?.address} placeholder="Vejnavn 1, 8600 Silkeborg" /></label>
      <label className="span-2">Kunde (kan følge besøg og rapporter i kundeportalen)<select name="customer_id" defaultValue={location?.customer_id ?? ""}><option value="">Ingen kunde valgt</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
      <label>Kontaktperson<input name="contact_name" defaultValue={location?.contact_name ?? ""} /></label>
      <label>Kontakttelefon<input name="contact_phone" type="tel" defaultValue={location?.contact_phone ?? ""} /></label>
      <label>Dørkode / nøgleboks-kode<input name="door_code" defaultValue={location?.door_code ?? ""} placeholder="Fx 4821#" autoComplete="off" /></label>
      <label>Alarm (kode og hvordan)<input name="alarm_code" defaultValue={location?.alarm_code ?? ""} placeholder="Fx 1234 + OFF, panel til højre for døren" autoComplete="off" /></label>
      <label>Nøgle<input name="key_info" defaultValue={location?.key_info ?? ""} placeholder="Fx nøgleboks ved bagdøren, nøgle nr. 12" /></label>
      <label>Parkering<input name="parking_info" defaultValue={location?.parking_info ?? ""} placeholder="Fx gæsteparkering i gården" /></label>
      <label className="span-2">Adgang – øvrigt<textarea name="access_notes" rows={2} defaultValue={location?.access_notes ?? ""} placeholder="Hvilken indgang, hvor rengøringsrummet er, hvem man melder sig hos…" /></label>
      <label className="span-2">Sådan gør vi her (vises på vagten)<textarea name="instructions" rows={4} defaultValue={location?.instructions ?? ""} placeholder={"Fx\nStart i køkkenet.\nBrug kun den grønne klud på toiletterne.\nLås og slå alarmen til, når du går."} /></label>
      <p className="span-2" style={{ margin: 0, fontSize: ".85rem", opacity: 0.75 }}>Koder vises kun for medarbejdere, der er sat på en vagt på stedet – ikke på ledige vagter.</p>
      <label>Pris ekskl. moms (udførte besøg foreslås til fakturering)<input name="billing_price" inputMode="decimal" defaultValue={location?.billing_price != null ? String(location.billing_price).replace(".", ",") : ""} placeholder="Tom, hvis stedet er med i en fast aftale" /></label>
      <label>Prisen er pr.<select name="billing_unit" defaultValue={location?.billing_unit ?? "visit"}><option value="visit">besøg</option><option value="hour">time (godkendte timer)</option></select></label>
      <label className="span-2">Fakturér besøg fra og med<input name="billing_from" type="date" defaultValue={location?.billing_from ?? ""} /></label>
      <label>Radius i meter (bruges kun, hvis grunden ikke er valgt på kortet)<input name="radius_m" type="number" min={50} max={2000} defaultValue={location?.radius_m ?? 200} /></label>
      <label className="admin-check-row"><input type="checkbox" name="require_gps" defaultChecked={location?.require_gps !== false} /> Medarbejderen kan kun tjekke ind på virksomhedens grund</label>
      <label className="admin-check-row span-2"><input type="checkbox" name="checkout_checklist" defaultChecked={location?.checkout_checklist !== false} /> Tjeklisten skal gennemgås, før medarbejderen kan tjekke ud</label>
      <div className="admin-form-actions span-2"><button type="submit" className="admin-primary">Gem sted</button></div>
    </div>
  )
}

export default async function LocationsPage({ searchParams }: { searchParams: Promise<{ gemt?: string; fejl?: string; vis?: string }> }) {
  const { org } = await requireRolePage(["admin"], "/admin/steder")
  const { gemt, fejl, vis } = await searchParams
  const { locations, error } = await loadLocations(org.id, vis !== "alle")
  const { data: taskRows } = await createAdminClient().from("location_tasks").select("location_id").eq("org_id", org.id).eq("active", true).limit(5000)
  const { data: customerRows } = await createAdminClient().from("customers").select("id, name, company, contact_name, phone").eq("org_id", org.id).order("name").limit(1000)
  const customers: CustomerOption[] = (customerRows ?? []).map((c) => ({ id: String(c.id), label: (c.company as string | null) || String(c.name) }))
  const taskCount = new Map<string, number>()
  for (const t of taskRows ?? []) taskCount.set(String(t.location_id), (taskCount.get(String(t.location_id)) ?? 0) + 1)

  return (
    <main className="admin-shell">
      <div className="admin-workspace">
        <p className="admin-eyebrow">{org.name} / Steder</p>
        <div className="admin-workspace-heading"><div><h1>Steder</h1><p>Kunder og adresser, hvor der gøres rent. Positionen bruges, når medarbejderne tjekker ind.</p></div></div>

        {gemt === "1" && <p className="admin-notice is-ok" role="status">Stedet er gemt, og positionen er fundet på kortet. Åbn stedet for at se området.</p>}
        {gemt === "uden-position" && <p className="admin-notice" role="status">Stedet er gemt, men adressen blev ikke fundet. Skriv postnummer og by med, eller åbn stedet og sæt punktet på kortet.</p>}
        {gemt === "uden-grund" && <p className="admin-notice" role="status">Stedet er gemt, men grunden blev ikke fundet automatisk. Åbn stedet, og vælg eller tegn den på kortet.</p>}
        {!cadastreConfigured() && <p className="admin-notice" role="status">Matriklen er ikke slået til endnu, så grund, areal og bygningsdata mangler, og der bruges bygningens omrids. Læg en gratis nøgle fra Datafordeleren ind i Vercel som DATAFORDELER_API_KEY.</p>}
        {fejl && <p className="admin-notice is-error" role="alert">{fejl}</p>}
        {error && <p className="admin-notice is-error" role="alert">{error}</p>}

        <AddLocation
          customers={(customerRows ?? []).map((c) => ({ id: String(c.id), label: (c.company as string | null) || String(c.name), contact: (c.contact_name as string | null) ?? null, phone: (c.phone as string | null) ?? null }))}
          checklists={standardChecklists.map((c) => ({ key: c.key, name: c.name, count: c.items.length }))}
        />
        <details className="admin-form">
          <summary><Plus className="size-4" aria-hidden="true" /> Opret manuelt</summary>
          <form action={saveLocation}><LocationFields customers={customers} /></form>
        </details>

        <nav className="admin-tabs" aria-label="Filter">
          <a href="?vis=aktive" aria-current={vis !== "alle" ? "page" : undefined}>Aktive</a>
          <a href="?vis=alle" aria-current={vis === "alle" ? "page" : undefined}>Alle</a>
        </nav>

        {locations.filter((l) => l.lat !== null && l.lng !== null).length > 1 && (
          <details className="admin-form">
            <summary><MapPin className="size-4" aria-hidden="true" /> Alle steder på kortet</summary>
            <LocationsMap dots={locations.filter((l) => l.lat !== null && l.lng !== null).map((l) => ({ id: l.id, name: l.name, lat: l.lat!, lng: l.lng! }))} />
          </details>
        )}

        <div className="admin-mail-list">
          {locations.map((l) => (
            <details key={l.id} className="admin-location">
              <summary>
                <div>
                  <strong>{l.name}{!l.active ? " (inaktiv)" : ""}</strong>
                  <small><MapPin className="size-3 inline" aria-hidden="true" /> {l.address}</small>
                </div>
                {!(l.door_code || l.key_info || l.access_notes) && <span className="admin-badge status-new">Mangler kode/adgang</span>}
                {!taskCount.get(l.id) ? <span className="admin-badge status-new">Mangler tjekliste</span> : <span className="admin-badge">{taskCount.get(l.id)} opgaver</span>}
                {!l.customer_id && <span className="admin-badge status-new">Mangler kunde</span>}
                {!l.require_gps && <span className="admin-badge status-new">Check-in tilladt overalt</span>}
                <span className={`admin-badge ${l.boundary ? "status-won" : "status-new"}`}>{l.lat === null ? "Mangler position" : l.boundary ? l.boundary_label ?? "Grund valgt" : `Kun cirkel · ${l.radius_m} m`}</span>
              </summary>
              <div className="admin-location-body">
                <p className="admin-inline-form"><a href={`/admin/steder/${l.id}`} className="admin-primary">Åbn stedet</a> <a href={mapsLink(l.address)} target="_blank" rel="noreferrer">Vis på kort</a> <UseMyPosition id={l.id} /></p>
                <GeofenceMap id={l.id} lat={l.lat} lng={l.lng} radius={l.radius_m} boundary={l.boundary ?? null} source={l.boundary_source ?? null} label={l.boundary_label ?? null} search={/\b\d{4}\b/.test(l.address) ? l.address : `${l.name}, ${l.address}`} />
                <form action={saveLocation}><LocationFields location={l} customers={customers} /></form>
                <form action={toggleLocation} className="admin-job-delete">
                  <input type="hidden" name="id" value={l.id} />
                  <input type="hidden" name="active" value={String(!l.active)} />
                  <button type="submit">{l.active ? "Gør inaktiv" : "Gør aktiv igen"}</button>
                </form>
              </div>
            </details>
          ))}
          {!locations.length && !error && <div className="admin-empty-state admin-empty-state-compact"><strong>0</strong><span>steder</span><p>Skriv jeres første adresse i feltet ovenfor.</p></div>}
        </div>
      </div>
    </main>
  )
}
