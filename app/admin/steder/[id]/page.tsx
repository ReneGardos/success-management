import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, Download, MapPin } from "lucide-react"
import { requireRolePage } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { mapsLink } from "@/lib/geo"
import { productStatusLabels } from "@/lib/backend/reports"
import { standardChecklists } from "@/lib/standard-checklists"
import { addTask, applyChecklist, deleteChecklistTemplate, importTasksFromQuote, saveChecklistTemplate, updateTask } from "./actions"

export const dynamic = "force-dynamic"

export default async function LocationDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ hentet?: string; fejl?: string; skabelon?: string }> }) {
  const { id } = await params
  const { org } = await requireRolePage(["admin"], `/admin/steder/${id}`)
  const sp = await searchParams
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const db = createAdminClient()
  const { data: loc } = await db.from("locations").select("id, name, address, access_notes, customer:customers(id, name, company)").eq("org_id", org.id).eq("id", id).maybeSingle()
  if (!loc) notFound()
  const [{ data: tasks }, { data: stock }, { data: reports }] = await Promise.all([
    db.from("location_tasks").select("id, label, area, position, requires_photo").eq("org_id", org.id).eq("location_id", id).order("position"),
    db.from("location_products").select("status, updated_at, product:products(name)").eq("org_id", org.id).eq("location_id", id),
    db.from("cleaning_reports").select("id, created_at, status").eq("org_id", org.id).eq("location_id", id).order("created_at", { ascending: false }).limit(8),
  ])
  const [{ data: templates }, { data: otherTasks }, { data: otherLocs }] = await Promise.all([
    db.from("checklist_templates").select("id, name, items").eq("org_id", org.id).order("name"),
    db.from("location_tasks").select("location_id").eq("org_id", org.id).eq("active", true).neq("location_id", id).limit(5000),
    db.from("locations").select("id, name").eq("org_id", org.id).neq("id", id).order("name").limit(500),
  ])
  const { data: views } = await db.from("code_views").select("id, user_id, viewed_at").eq("org_id", org.id).eq("location_id", id).order("viewed_at", { ascending: false }).limit(15)
  const codeViews = views ?? []
  const viewerIds = [...new Set(codeViews.map((v) => String(v.user_id)).filter((v) => v !== "null"))]
  const { data: viewerRows } = viewerIds.length ? await db.from("profiles").select("id, full_name").in("id", viewerIds) : { data: [] }
  const viewer = new Map((viewerRows ?? []).map((r) => [String(r.id), (r.full_name as string | null) ?? "Ukendt"]))
  const otherCount = new Map<string, number>()
  for (const t of otherTasks ?? []) otherCount.set(String(t.location_id), (otherCount.get(String(t.location_id)) ?? 0) + 1)
  const sources = (otherLocs ?? []).filter((l) => otherCount.get(String(l.id)))
  const cust = loc.customer as unknown as { id: string; name: string; company: string | null } | null

  return (
    <main className="admin-shell crm">
      <Link href="/admin/steder" className="crm-back"><ArrowLeft className="size-4" /> Steder</Link>
      <header className="crm-head">
        <div><p className="crm-kicker">Sted{cust ? <> · <Link href={`/admin/kunder/${cust.id}`}>{cust.company || cust.name}</Link></> : null}</p><h1>{loc.name}</h1><p className="crm-head-sub"><MapPin className="size-3 inline" /> <a href={mapsLink(loc.address)} target="_blank" rel="noreferrer">{loc.address}</a></p></div>
        <div className="crm-inline">
          <Link href={`/admin/steder/${loc.id}/qr`} className="crm-btn">QR-skilt til check-in</Link>
          <form action={importTasksFromQuote}><input type="hidden" name="location_id" value={loc.id} /><button className="crm-btn crm-btn-primary" type="submit"><Download className="size-4" /> Hent opgaver fra tilbud</button></form>
        </div>
      </header>
      {sp.hentet && <p className="admin-notice is-ok" role="status">{sp.hentet} opgaver lagt på tjeklisten.</p>}
      {sp.skabelon && <p className="admin-notice is-ok" role="status">Skabelonen “{sp.skabelon}” er gemt og kan bruges på alle steder.</p>}
      {sp.fejl && <p className="admin-notice is-error" role="alert">{sp.fejl}</p>}

      <div className="crm-pairs">
        <article className="crm-card">
          <header className="crm-card-head"><div><h2>Tjekliste</h2><p>Gennemgås af medarbejderen, før der kan tjekkes ud</p></div></header>
          <ul className="crm-list">
            {(tasks ?? []).map((t) => (
              <li key={t.id}>
                <form action={updateTask} className="crm-inline" style={{ width: "100%" }}>
                  <input type="hidden" name="id" value={t.id} />
                  <input name="label" defaultValue={t.label} aria-label="Opgave" style={{ flex: 1 }} />
                  <input name="area" defaultValue={t.area ?? ""} placeholder="Rum" aria-label="Rum" style={{ width: 110 }} />
                  <input name="position" type="number" defaultValue={t.position} aria-label="Rækkefølge" style={{ width: 64 }} />
                  <label className="task-photo"><input type="checkbox" name="requires_photo" defaultChecked={Boolean(t.requires_photo)} /> Kræv billede</label>
                  <button className="crm-btn" type="submit">Gem</button>
                  <button className="crm-btn" type="submit" name="delete" value="1" aria-label="Slet">×</button>
                </form>
              </li>
            ))}
          </ul>
          {!tasks?.length && (
            <>
              <p className="crm-empty">Ingen opgaver endnu. Start med en færdig liste, og ret den til bagefter.</p>
              <div className="std-lists">
                {standardChecklists.map((c) => <form key={c.key} action={applyChecklist}><input type="hidden" name="location_id" value={loc.id} /><input type="hidden" name="source" value={`std:${c.key}`} /><button type="submit"><strong>{c.name}</strong><small>{c.items.length} opgaver</small></button></form>)}
              </div>
            </>
          )}
          <form action={addTask} className="grid gap-2" style={{ marginTop: 12 }}>
            <input type="hidden" name="location_id" value={loc.id} />
            <textarea name="labels" rows={3} placeholder={"Én opgave pr. linje, fx\nStøvsug alle kontorer\nTøm skraldespande"} />
            <div className="crm-inline"><input name="area" placeholder="Rum (valgfri)" /><button className="crm-btn crm-btn-primary" type="submit">Tilføj opgaver</button></div>
          </form>
          <h3 className="crm-sub-title" style={{ marginTop: 18 }}>Skabeloner</h3>
            <form action={applyChecklist} className="grid gap-2">
              <input type="hidden" name="location_id" value={loc.id} />
              <select name="source" required defaultValue="" aria-label="Hent tjekliste fra">
                <option value="" disabled>Hent tjekliste fra …</option>
                {(templates ?? []).length > 0 && <optgroup label="Skabeloner">{(templates ?? []).map((t) => <option key={t.id} value={`tpl:${t.id}`}>{t.name} ({Array.isArray(t.items) ? t.items.length : 0} opgaver)</option>)}</optgroup>}
                <optgroup label="Færdige lister">{standardChecklists.map((c) => <option key={c.key} value={`std:${c.key}`}>{c.name} ({c.items.length} opgaver)</option>)}</optgroup>
                {sources.length > 0 && <optgroup label="Kopiér fra et andet sted">{sources.map((l) => <option key={l.id} value={`loc:${l.id}`}>{l.name} ({otherCount.get(String(l.id))} opgaver)</option>)}</optgroup>}
              </select>
              <div className="crm-inline"><label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" name="replace" /> Erstat den nuværende liste</label><button className="crm-btn crm-btn-primary" type="submit">Indsæt</button></div>
            </form>
          {(tasks ?? []).length > 0 && (
            <form action={saveChecklistTemplate} className="crm-inline" style={{ marginTop: 10 }}>
              <input type="hidden" name="location_id" value={loc.id} />
              <input name="name" placeholder="Navn, fx Kontor standard" maxLength={80} required style={{ flex: 1 }} />
              <button className="crm-btn" type="submit">Gem denne liste som skabelon</button>
            </form>
          )}
          {(templates ?? []).length > 0 && (
            <ul className="crm-list" style={{ marginTop: 8 }}>
              {(templates ?? []).map((t) => <li key={t.id}><span>{t.name} <small>· {Array.isArray(t.items) ? t.items.length : 0} opgaver</small></span><form action={deleteChecklistTemplate}><input type="hidden" name="id" value={t.id} /><input type="hidden" name="location_id" value={loc.id} /><button className="crm-btn" type="submit" aria-label={`Slet skabelonen ${t.name}`}>Slet</button></form></li>)}
            </ul>
          )}
        </article>
        <article className="crm-card">
          <header className="crm-card-head"><div><h2>Produkter på stedet</h2></div><Link href="/admin/forsyning" className="crm-link">Forsyning</Link></header>
          {stock?.length ? <ul className="crm-list">{stock.map((s, i) => <li key={i}><span>{(s.product as unknown as { name: string } | null)?.name}</span><span className={`crm-pill ${s.status === "ok" ? "inv-paid" : s.status === "low" ? "status-in_progress" : "inv-overdue"}`}>{productStatusLabels[s.status as "ok"]}</span></li>)}</ul> : <p className="crm-empty">Ingen status endnu. Den kommer fra medarbejdernes rapporter.</p>}
          <h3 className="crm-sub-title" style={{ marginTop: 16 }}>Seneste rapporter</h3>
          {reports?.length ? <ul className="crm-list">{reports.map((r) => <li key={r.id}><Link href={`/admin/rapporter/${r.id}`}>{new Date(r.created_at).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short" })}</Link><small>{r.status === "submitted" ? "Sendt" : "I gang"}</small></li>)}</ul> : <p className="crm-empty">Ingen rapporter endnu.</p>}
          <h3 className="crm-sub-title" style={{ marginTop: 16 }}>Hvem har set koden</h3>
          {codeViews.length ? <ul className="crm-list">{codeViews.map((v) => <li key={v.id}><span>{viewer.get(String(v.user_id)) ?? "Slettet bruger"}</span><small>{new Date(v.viewed_at).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></li>)}</ul> : <p className="crm-empty">Ingen har åbnet dør- eller alarmkoden endnu. Medarbejdere ser den kun ved at trykke “Vis kode” på en vagt her.</p>}
        </article>
      </div>
    </main>
  )
}
