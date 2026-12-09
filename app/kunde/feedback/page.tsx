import Link from "next/link"
import { createAdminClient } from "@/lib/supabase/admin"
import { customerPortal } from "@/lib/portal"
import PhotoUpload from "@/components/photo-upload"
import CustomerIssueForm from "@/components/customer-issue-form"
import { customerUploadTarget, registerCustomerPhoto } from "../actions"

export const dynamic = "force-dynamic"
export const metadata = { title: "Feedback" }

export default async function CustomerFeedback({ searchParams }: { searchParams: Promise<{ tak?: string; fejl?: string; mangler?: string; rapport?: string }> }) {
  const p = await customerPortal("/kunde/feedback")
  const sp = await searchParams
  const { data: history } = await createAdminClient().from("customer_feedback").select("id, message, status, created_at, handled_at, location:locations(name)").eq("org_id", p.org.id).in("customer_id", p.ids).order("created_at", { ascending: false }).limit(30)
  // "Kommentér" from the report list: the message is tied to that report.
  const db = createAdminClient()
  const { data: rep } = sp.rapport && /^[0-9a-f-]{36}$/i.test(sp.rapport) && p.locIds.length
    ? await db.from("cleaning_reports").select("id, created_at, location_id, job:jobs(scheduled_start)").eq("org_id", p.org.id).eq("id", sp.rapport).in("location_id", p.locIds).eq("status", "submitted").eq("customer_visible", true).maybeSingle()
    : { data: null }
  const repWhen = rep ? ((rep.job as unknown as { scheduled_start: string | null } | null)?.scheduled_start ?? rep.created_at) : null
  const report = rep && repWhen ? { id: String(rep.id), label: `${new Date(repWhen).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "long", day: "numeric", month: "long" })}${p.locations.find((l) => l.id === rep.location_id) ? ` · ${p.locations.find((l) => l.id === rep.location_id)!.name}` : ""}` } : undefined
  return (
    <main className="pt-page">
      <header className="pt-head"><h1>Skriv til os – med billede</h1><p>Er noget ikke gjort ordentligt, eller er der noget, vi skal vide? Skriv en besked, og tag et billede med det samme. Det går direkte til kontoret.</p></header>
      <div className="pt-pairs">
        <section className="pt-card">
          {sp.fejl && <p className="field-err" role="alert">Skriv en kort besked.</p>}
          {sp.tak ? (
            <>
              <p className="field-ok" role="status">Tak! Vi har fået din besked{sp.mangler ? "" : " og dine billeder"}. Du kan tilføje flere billeder herunder.</p>
              {sp.mangler && <p className="field-err" role="alert">{sp.mangler} billede(r) blev ikke uploadet. Prøv at tilføje dem igen herunder.</p>}
              {/^[0-9a-f-]{36}$/i.test(sp.tak) && <PhotoUpload requestTarget={customerUploadTarget.bind(null, sp.tak)} register={registerCustomerPhoto.bind(null, sp.tak)} label="Tilføj billede" />}
              <p><Link href="/kunde/feedback" className="pt-link">Skriv en ny besked</Link></p>
            </>
          ) : (
            <CustomerIssueForm locations={p.locations.map((l) => ({ id: l.id, name: l.name }))} disabled={Boolean(p.preview)} report={report} />
          )}
        </section>
        <section className="pt-card">
          <h2>Tidligere beskeder</h2>
          <ul className="pt-mini">
            {(history ?? []).map((f) => (
              <li key={f.id}>
                <span><strong>{f.message.length > 80 ? `${f.message.slice(0, 80)}…` : f.message}</strong><small>{new Date(f.created_at).toLocaleDateString("da-DK")}{(f.location as unknown as { name: string } | null)?.name ? ` · ${(f.location as unknown as { name: string }).name}` : ""}</small></span>
                <b><span className={`pt-pill ${f.status === "handled" ? "s-done" : "s-open"}`}>{f.status === "handled" ? "Løst" : "Modtaget"}</span></b>
              </li>
            ))}
            {!history?.length && <li className="pt-empty">Ingen beskeder endnu.</li>}
          </ul>
        </section>
      </div>
    </main>
  )
}
