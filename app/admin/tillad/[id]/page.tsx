import Link from "next/link"
import { notFound } from "next/navigation"
import { revalidatePath } from "next/cache"
import { requireRoleAction, requireRolePage } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { notifyUsers } from "@/lib/backend/notify"
import { formatDay, formatTime } from "@/lib/time"

export const dynamic = "force-dynamic"
export const metadata = { title: "Tillad check-in" }

/** The office opens one shift for check-in away from the ground (wrong boundary, broken GPS). */
async function allow(formData: FormData) {
  "use server"
  const { org, user } = await requireRoleAction(["admin"])
  const id = String(formData.get("id") ?? "")
  if (!/^[0-9a-f-]{36}$/i.test(id)) return
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").update({ gps_waived_at: new Date().toISOString(), gps_waived_by: user.id }).eq("org_id", org.id).eq("id", id).is("gps_waived_at", null).select("id, location:locations(name)").maybeSingle()
  if (job) {
    const { data: people } = await db.from("job_assignments").select("employee_id").eq("org_id", org.id).eq("job_id", id)
    await notifyUsers(org, (people ?? []).map((p) => String(p.employee_id)), { kind: "shift", title: "Du kan tjekke ind nu", body: `Kontoret har åbnet for ${(job.location as unknown as { name: string } | null)?.name ?? "vagten"}.`, href: `/medarbejder/vagt/${id}` })
  }
  revalidatePath(`/admin/tillad/${id}`)
}

export default async function AllowCheckIn({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { org } = await requireRolePage(["admin"], `/admin/tillad/${id}`)
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const db = createAdminClient()
  const { data: job } = await db.from("jobs").select("id, title, scheduled_start, gps_waived_at, location:locations(name, address, boundary_label), assigned:job_assignments(employee_id)").eq("org_id", org.id).eq("id", id).maybeSingle()
  if (!job) notFound()
  const loc = job.location as unknown as { name: string; address: string; boundary_label: string | null } | null
  const ids = ((job.assigned as unknown as { employee_id: string }[] | null) ?? []).map((a) => String(a.employee_id))
  const [{ data: people }, { data: entries }] = await Promise.all([
    ids.length ? db.from("profiles").select("id, full_name, phone").in("id", ids) : Promise.resolve({ data: [] }),
    db.from("time_entries").select("id").eq("org_id", org.id).eq("job_id", id).limit(1),
  ])
  return (
    <main className="admin-shell crm pg">
      <header className="crm-head"><div><h1>Tillad check-in</h1><p className="crm-head-sub">{loc?.name ?? job.title ?? "Vagt"}{job.scheduled_start ? ` · ${formatDay(job.scheduled_start)} kl. ${formatTime(job.scheduled_start)}` : ""}</p></div></header>
      <article className="crm-card">
        <ul className="crm-list">
          {(people ?? []).map((p) => <li key={p.id}><span>{p.full_name ?? "Medarbejder"}</span>{p.phone ? <a href={`tel:${String(p.phone).replace(/\s+/g, "")}`}>Ring {p.phone}</a> : null}</li>)}
          <li><span>Godkendt område</span><small>{loc?.boundary_label ?? "Ingen grund valgt"}</small></li>
        </ul>
        {entries?.length ? <p className="admin-notice is-ok" style={{ marginTop: 14 }}>Der er allerede tjekket ind på vagten.</p>
          : job.gps_waived_at ? <p className="admin-notice is-ok" style={{ marginTop: 14 }}>Vagten er åbnet, og medarbejderen har fået besked. Ret starttiden under Timer, hvis check-in blev forsinket.</p>
          : <form action={allow} style={{ marginTop: 14 }}><input type="hidden" name="id" value={job.id} /><p className="admin-form-hint">Gælder kun denne vagt. Afstanden bliver stadig gemt.</p><button type="submit" className="crm-btn crm-btn-primary">Tillad check-in på denne vagt</button></form>}
        <p style={{ margin: "14px 0 0" }}><Link href="/admin/steder" className="crm-link">Er området forkert? Ret det under Steder</Link></p>
      </article>
    </main>
  )
}
