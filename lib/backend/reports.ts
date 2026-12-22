import { randomUUID } from "node:crypto"
import { createAdminClient } from "@/lib/supabase/admin"

export type ReportItem = { id: string; task_id: string | null; label: string; area: string | null; done: boolean; note: string | null; position: number; requires_photo: boolean }
export type Product = { id: string; name: string; unit: string }
export type ReportProduct = { product_id: string; status: "ok" | "low" | "missing"; qty_taken: number }
export type Photo = { id: string; kind: string; caption: string | null; path: string; url: string | null; created_at: string; uploaded_by: string | null; item_id: string | null }
export type Report = {
  id: string
  org_id: string
  job_id: string | null
  location_id: string | null
  employee_id: string | null
  time_entry_id: string | null
  status: "draft" | "submitted"
  note: string | null
  customer_visible: boolean
  public_token: string
  submitted_at: string | null
  created_at: string
  customer_rating: number | null
  customer_comment: string | null
  rated_at: string | null
  signature_path: string | null
  signed_name: string | null
  signed_at: string | null
  signatureUrl?: string | null
  items: ReportItem[]
  products: ReportProduct[]
  photos: Photo[]
}

export const BUCKET = "org-photos"
export const productStatusLabels = { ok: "Nok", low: "Snart tom", missing: "Mangler" } as const
export const photoKindLabels: Record<string, string> = { issue: "Problem", unusual: "Ud over det sædvanlige", before: "Før", after: "Efter", customer: "Fra kunden", chat: "Chat", signature: "Underskrift" }

/** First line of a quote line description, used as a checklist label. */
const taskLabel = (description: string) => description.split("\n")[0].replace(/\s*\([^)]*\)\s*$/, "").trim()

/** Suggests checklist tasks for a location from its latest accepted quote (fixed lines). */
export async function tasksFromQuote(orgId: string, locationId: string) {
  const db = createAdminClient()
  const { data: loc } = await db.from("locations").select("id, customer_id").eq("org_id", orgId).eq("id", locationId).maybeSingle()
  if (!loc) return []
  let query = db.from("quotes").select("id, billing").eq("org_id", orgId).eq("status", "accepted").order("accepted_at", { ascending: false }).limit(1)
  query = loc.customer_id ? query.or(`location_id.eq.${locationId},customer_id.eq.${loc.customer_id}`) : query.eq("location_id", locationId)
  const { data: quotes } = await query
  const quote = quotes?.[0]
  if (!quote) return []
  const { data: lines } = await db.from("quote_line_items").select("id, description, recurring, unit_price").eq("org_id", orgId).eq("quote_id", quote.id).order("position")
  return (lines ?? [])
    .filter((l) => Number(l.unit_price) >= 0 && (l.recurring ?? quote.billing !== "one_time"))
    .map((l) => ({ label: taskLabel(String(l.description)), quote_line_id: String(l.id) }))
    .filter((t) => t.label && !/^rabat/i.test(t.label))
}

/** Finds or creates the employee's report for a shift, with the location's checklist. */
export async function ensureReport(orgId: string, jobId: string, employeeId: string) {
  const db = createAdminClient()
  const { data: existing } = await db.from("cleaning_reports").select("id").eq("org_id", orgId).eq("job_id", jobId).eq("employee_id", employeeId).maybeSingle()
  if (existing) return String(existing.id)
  const { data: job } = await db.from("jobs").select("id, location_id").eq("org_id", orgId).eq("id", jobId).maybeSingle()
  if (!job) throw new Error("Vagten findes ikke.")
  const { data: entry } = await db.from("time_entries").select("id").eq("org_id", orgId).eq("job_id", jobId).eq("employee_id", employeeId).order("check_in_at", { ascending: false }).limit(1).maybeSingle()
  const { data: report, error } = await db
    .from("cleaning_reports")
    .insert({ org_id: orgId, job_id: jobId, location_id: job.location_id, employee_id: employeeId, time_entry_id: entry?.id ?? null })
    .select("id")
    .single()
  if (error || !report) {
    // Created concurrently (unique job+employee): use that one.
    const { data: again } = await db.from("cleaning_reports").select("id").eq("org_id", orgId).eq("job_id", jobId).eq("employee_id", employeeId).maybeSingle()
    if (again) return String(again.id)
    throw new Error(error?.message ?? "Rapporten blev ikke oprettet.")
  }
  let tasks: { label: string; area: string | null; id: string | null; photo?: boolean }[] = []
  if (job.location_id) {
    const { data: lt } = await db.from("location_tasks").select("id, label, area, requires_photo").eq("org_id", orgId).eq("location_id", job.location_id).eq("active", true).order("position")
    tasks = (lt ?? []).map((t) => ({ id: String(t.id), label: t.label, area: t.area, photo: Boolean(t.requires_photo) }))
    if (!tasks.length) tasks = (await tasksFromQuote(orgId, job.location_id)).map((t) => ({ id: null, label: t.label, area: null }))
  }
  if (!tasks.length) tasks = ["Støvsugning og gulvvask", "Aftørring af borde og kontaktflader", "Køkken", "Toiletter", "Tømning af affald"].map((label) => ({ id: null, label, area: null }))
  await db.from("cleaning_report_items").insert(tasks.map((t, i) => ({ org_id: orgId, report_id: report.id, task_id: t.id, label: t.label, area: t.area, requires_photo: Boolean(t.photo), position: i })))
  return String(report.id)
}

export async function signedUrls(paths: string[]) {
  if (!paths.length) return new Map<string, string>()
  const { data } = await createAdminClient().storage.from(BUCKET).createSignedUrls(paths, 60 * 60)
  return new Map((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path!, d.signedUrl]))
}

export async function loadReport(orgId: string, id: string): Promise<Report | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const db = createAdminClient()
  const { data } = await db.from("cleaning_reports").select("*").eq("org_id", orgId).eq("id", id).maybeSingle()
  if (!data) return null
  return withDetails(data as Report)
}

export async function loadReportByToken(token: string) {
  if (!/^[a-f0-9]{20,64}$/.test(token)) return null
  const { data } = await createAdminClient().from("cleaning_reports").select("*").eq("public_token", token).maybeSingle()
  return data ? withDetails(data as Report) : null
}

async function withDetails(r: Report): Promise<Report> {
  const db = createAdminClient()
  const [{ data: items }, { data: products }, { data: photos }] = await Promise.all([
    db.from("cleaning_report_items").select("id, task_id, label, area, done, note, position, requires_photo").eq("org_id", r.org_id).eq("report_id", r.id).order("position"),
    db.from("report_products").select("product_id, status, qty_taken").eq("org_id", r.org_id).eq("report_id", r.id),
    db.from("photos").select("id, kind, caption, path, created_at, uploaded_by, item_id").eq("org_id", r.org_id).eq("report_id", r.id).order("created_at"),
  ])
  const urls = await signedUrls([...(photos ?? []).map((p) => String(p.path)), ...(r.signature_path ? [r.signature_path] : [])])
  return {
    ...r,
    signatureUrl: r.signature_path ? urls.get(r.signature_path) ?? null : null,
    items: (items ?? []) as ReportItem[],
    products: (products ?? []).map((p) => ({ ...p, qty_taken: Number(p.qty_taken) })) as ReportProduct[],
    photos: (photos ?? []).map((p) => ({ ...p, url: urls.get(String(p.path)) ?? null })) as Photo[],
  }
}

export async function loadProducts(orgId: string) {
  const { data } = await createAdminClient().from("products").select("id, name, unit").eq("org_id", orgId).eq("active", true).order("position").order("name")
  return (data ?? []) as Product[]
}

/** A signed upload URL so phones upload photos straight to storage (no size limit on the app server). */
export async function photoUploadTarget(orgId: string, folder: string, contentType: string) {
  const ext = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg"
  const path = `${orgId}/${folder}/${randomUUID()}.${ext}`
  const { data, error } = await createAdminClient().storage.from(BUCKET).createSignedUploadUrl(path)
  if (error || !data) throw new Error(error?.message ?? "Upload kunne ikke startes.")
  return { path, token: data.token }
}

/** Only accept paths that were issued for this organization and folder. */
export const pathAllowed = (orgId: string, folder: string, path: string) => new RegExp(`^${orgId}/${folder}/[0-9a-f-]{36}\\.(jpg|png|webp)$`).test(path)

export type MyReportRow = { id: string; jobId: string | null; status: "draft" | "submitted"; when: string; place: string; done: number; total: number; photos: number; rating: number | null; note: string | null }
export type MissingReport = { jobId: string; when: string; place: string; started: boolean }

/** The employee's own shifts from the last 14 days that were worked but have no submitted report. */
export async function missingReports(orgId: string, employeeId: string): Promise<MissingReport[]> {
  const db = createAdminClient()
  const { data: mine } = await db.from("job_assignments").select("job_id").eq("org_id", orgId).eq("employee_id", employeeId)
  const ids = (mine ?? []).map((m) => String(m.job_id))
  if (!ids.length) return []
  const [{ data: jobs }, { data: reports }] = await Promise.all([
    db.from("jobs").select("id, title, customer_name, scheduled_start, status, location:locations(name)").eq("org_id", orgId).in("id", ids).in("status", ["in_progress", "completed"]).gte("scheduled_start", new Date(Date.now() - 14 * 86400000).toISOString()).lte("scheduled_start", new Date().toISOString()).order("scheduled_start", { ascending: false }).limit(50),
    db.from("cleaning_reports").select("job_id, status").eq("org_id", orgId).eq("employee_id", employeeId).gte("created_at", new Date(Date.now() - 20 * 86400000).toISOString()),
  ])
  const status = new Map((reports ?? []).map((r) => [String(r.job_id), String(r.status)]))
  return (jobs ?? []).filter((j) => status.get(String(j.id)) !== "submitted").map((j) => ({ jobId: String(j.id), when: String(j.scheduled_start), place: j.title || (j.location as unknown as { name: string } | null)?.name || j.customer_name || "Vagt", started: status.has(String(j.id)) }))
}

export async function missingReportCount(orgId: string, employeeId: string) {
  try { return (await missingReports(orgId, employeeId)).length } catch { return 0 }
}

/** The employee's own reports, newest first, with checklist progress and photo count. */
export async function myReports(orgId: string, employeeId: string, limit = 60): Promise<MyReportRow[]> {
  const db = createAdminClient()
  const { data: reports } = await db.from("cleaning_reports").select("id, job_id, status, note, created_at, submitted_at, customer_rating, job:jobs(title, scheduled_start), location:locations(name)").eq("org_id", orgId).eq("employee_id", employeeId).order("created_at", { ascending: false }).limit(limit)
  const ids = (reports ?? []).map((r) => String(r.id))
  if (!ids.length) return []
  const [{ data: items }, { data: photos }] = await Promise.all([
    db.from("cleaning_report_items").select("report_id, done").eq("org_id", orgId).in("report_id", ids),
    db.from("photos").select("report_id, kind").eq("org_id", orgId).in("report_id", ids),
  ])
  const score = new Map<string, [number, number]>()
  for (const i of items ?? []) { const s = score.get(String(i.report_id)) ?? [0, 0]; s[1]++; if (i.done) s[0]++; score.set(String(i.report_id), s) }
  const pics = new Map<string, number>()
  for (const ph of photos ?? []) if (ph.kind !== "signature") pics.set(String(ph.report_id), (pics.get(String(ph.report_id)) ?? 0) + 1)
  return (reports ?? []).map((r) => {
    const job = r.job as unknown as { title: string | null; scheduled_start: string | null } | null
    const [done, total] = score.get(String(r.id)) ?? [0, 0]
    return { id: String(r.id), jobId: (r.job_id as string | null) ?? null, status: r.status as "draft" | "submitted", when: job?.scheduled_start ?? String(r.created_at), place: job?.title || (r.location as unknown as { name: string } | null)?.name || "Vagt", done, total, photos: pics.get(String(r.id)) ?? 0, rating: r.customer_rating === null || r.customer_rating === undefined ? null : Number(r.customer_rating), note: (r.note as string | null) ?? null }
  })
}
