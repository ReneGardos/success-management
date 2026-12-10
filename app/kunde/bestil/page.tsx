import Link from "next/link"
import { createAdminClient } from "@/lib/supabase/admin"
import { customerPortal } from "@/lib/portal"
import { krRound } from "@/lib/pricing"
import { orderExtra } from "../actions"

export const dynamic = "force-dynamic"
export const metadata = { title: "Bestil" }

export default async function CustomerOrder({ searchParams }: { searchParams: Promise<{ sendt?: string; fejl?: string; igen?: string }> }) {
  const p = await customerPortal("/kunde/bestil")
  const sp = await searchParams
  const { data: services } = await createAdminClient().from("services").select("id, name, description, unit, unit_price, category").eq("org_id", p.org.id).eq("published", true).order("category").order("name").limit(60)
  // Earlier orders from the portal: "Bestil igen" fills in the form with the same tasks, place and note.
  const db = createAdminClient()
  const { data: past } = p.ids.length ? await db.from("leads").select("contact_request_id, created_at").eq("org_id", p.org.id).eq("source", "kundeportal").in("customer_id", p.ids).order("created_at", { ascending: false }).limit(5) : { data: [] }
  const pastIds = (past ?? []).map((l) => String(l.contact_request_id)).filter((v) => /^[0-9a-f-]{36}$/i.test(v))
  const { data: pastReq } = pastIds.length ? await db.from("contact_requests").select("id, service, message, created_at").eq("org_id", p.org.id).in("id", pastIds) : { data: [] }
  const previous = (pastReq ?? []).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 3).map((r) => {
    const lines = String(r.message ?? "").split("\n")
    const field = (prefix: string) => lines.find((l) => l.startsWith(prefix))?.slice(prefix.length).trim() ?? ""
    const note = lines.filter((l, i) => i > 0 && !/^(Opgaver|Sted|Ønsket dato): /.test(l)).join("\n").trim()
    const names = field("Opgaver: ").split(", ").filter(Boolean)
    return { id: String(r.id), when: String(r.created_at), names, place: field("Sted: "), note }
  })
  const again = previous.find((x) => x.id === sp.igen)
  const preChecked = new Set((services ?? []).filter((x) => again?.names.includes(String(x.name))).map((x) => String(x.id)))
  const preLocation = again ? p.locations.find((l) => l.name === again.place)?.id : undefined
  const groups = new Map<string, NonNullable<typeof services>>()
  for (const s of services ?? []) { const k = s.category || "Opgaver"; groups.set(k, [...(groups.get(k) ?? []), s]) }
  return (
    <main className="pt-page">
      <header className="pt-head"><h1>Bestil ekstra opgave</h1><p>Vinduespudsning, hovedrengøring eller noget helt tredje? Vælg, skriv en dato, så vender vi tilbage med pris og tid.</p></header>
      {sp.sendt && <p className="field-ok" role="status">Tak! {p.org.name} har fået jeres bestilling og vender tilbage hurtigst muligt.</p>}
      {sp.fejl && <p className="field-err" role="alert">{sp.fejl}</p>}
      {previous.length > 0 && !again && (
        <section className="pt-card">
          <h2>Bestil igen</h2>
          <ul className="pt-mini">
            {previous.map((x) => (
              <li key={x.id}>
                <span><strong>{x.names.join(", ") || x.note.slice(0, 60) || "Bestilling"}</strong><small>{new Date(x.when).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", day: "numeric", month: "short", year: "numeric" })}{x.place ? ` · ${x.place}` : ""}</small></span>
                <b><Link href={`/kunde/bestil?igen=${x.id}#bestil`} className="pt-link">Bestil det samme igen</Link></b>
              </li>
            ))}
          </ul>
        </section>
      )}
      {again && <p className="field-ok" role="status">Formularen er udfyldt som sidst. Vælg en dato, og tryk “Send bestilling”.</p>}
      <form action={orderExtra} className="pt-card rv-form" id="bestil">
        <fieldset disabled={Boolean(p.preview)}>
          {[...groups].map(([cat, list]) => (
            <div key={cat} className="pt-section">
              <h2>{cat}</h2>
              <div className="pt-checks">
                {list.map((s) => (
                  <label key={s.id}><input type="checkbox" name="service_id" value={s.id} defaultChecked={preChecked.has(String(s.id))} /><span><strong>{s.name}</strong>{s.description && <small>{s.description}</small>}</span>{Number(s.unit_price) > 0 && <em>fra {krRound(Number(s.unit_price))}/{s.unit}</em>}</label>
                ))}
              </div>
            </div>
          ))}
          <div className="pt-two">
            {p.locations.length > 0 && <label>Sted<select name="location_id" defaultValue={preLocation ?? p.locations[0].id}>{p.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
            <label>Ønsket dato<input type="date" name="wish_date" min={new Date().toISOString().slice(0, 10)} /></label>
          </div>
          <label>Besked<textarea name="note" rows={4} defaultValue={again?.note ?? ""} placeholder="Fx antal vinduer, adgang, nøgle eller andet vi skal vide" /></label>
          <button type="submit" className="field-btn field-btn-primary">Send bestilling</button>
        </fieldset>
      </form>
    </main>
  )
}
