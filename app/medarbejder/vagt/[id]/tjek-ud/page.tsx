import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { createAdminClient } from "@/lib/supabase/admin"
import { employeePortal } from "@/lib/portal"
import { ensureReport, loadProducts, loadReport } from "@/lib/backend/reports"
import ShiftFinish from "@/components/shift-finish"

export const dynamic = "force-dynamic"
export const metadata = { title: "Tjekliste og tjek ud" }

export default async function FinishPage({ params }: { params: Promise<{ id: string }> }) {
  const p = await employeePortal()
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const db = createAdminClient()
  const [{ data: job }, { data: entry }] = await Promise.all([
    db.from("jobs").select("id, title, customer_name, location:locations(name, checkout_checklist)").eq("org_id", p.org.id).eq("id", id).maybeSingle(),
    db.from("time_entries").select("id, check_in_at").eq("org_id", p.org.id).eq("job_id", id).eq("employee_id", p.userId).is("check_out_at", null).order("check_in_at", { ascending: false }).limit(1).maybeSingle(),
  ])
  if (!job) notFound()
  // Nothing to check out of (or read-only preview): the shift page explains the status.
  if (!entry || p.preview) redirect(`/medarbejder/vagt/${id}`)
  const loc = job.location as unknown as { name: string; checkout_checklist: boolean } | null
  const reportId = await ensureReport(p.org.id, id, p.userId)
  const [report, products] = await Promise.all([loadReport(p.org.id, reportId), loadProducts(p.org.id)])
  if (!report) notFound()
  return (
    <main className="pt-page sf-page">
      <Link href={`/medarbejder/vagt/${id}`} className="pt-link"><ArrowLeft className="size-4 inline" /> {job.title || loc?.name || job.customer_name || "Vagten"}</Link>
      <ShiftFinish
        entryId={String(entry.id)}
        jobId={id}
        reportId={reportId}
        checkInAt={String(entry.check_in_at)}
        required={loc?.checkout_checklist !== false}
        reportNote={report.note ?? ""}
        products={products.map((x) => ({ id: x.id, name: x.name }))}
        items={report.items.map((i) => ({ id: i.id, label: i.label, area: i.area, done: i.done, reason: i.note ?? "", needsPhoto: i.requires_photo, photos: report.photos.filter((ph) => ph.item_id === i.id && ph.url).map((ph) => ({ id: ph.id, url: ph.url!, kind: ph.kind })) }))}
      />
    </main>
  )
}
