"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { tasksFromQuote } from "@/lib/backend/reports"
import { standardChecklists } from "@/lib/standard-checklists"

const text = (formData: FormData, key: string, max = 200) => String(formData.get(key) ?? "").trim().slice(0, max)

async function ownLocation(orgId: string, id: string) {
  const { data } = await createAdminClient().from("locations").select("id").eq("org_id", orgId).eq("id", id).maybeSingle()
  if (!data) throw new Error("Stedet findes ikke.")
}

export async function addTask(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const locationId = text(formData, "location_id", 64)
  await ownLocation(org.id, locationId)
  const labels = text(formData, "labels", 4000).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 50)
  const area = text(formData, "area", 60) || null
  const db = createAdminClient()
  const { count } = await db.from("location_tasks").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("location_id", locationId)
  if (labels.length) await db.from("location_tasks").insert(labels.map((label, i) => ({ org_id: org.id, location_id: locationId, label, area, position: (count ?? 0) + i })))
  revalidatePath(`/admin/steder/${locationId}`)
}

export async function importTasksFromQuote(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const locationId = text(formData, "location_id", 64)
  await ownLocation(org.id, locationId)
  const tasks = await tasksFromQuote(org.id, locationId)
  if (!tasks.length) redirect(`/admin/steder/${locationId}?fejl=${encodeURIComponent("Fandt ikke et accepteret tilbud for stedet eller kunden.")}`)
  const db = createAdminClient()
  const { data: existing } = await db.from("location_tasks").select("label").eq("org_id", org.id).eq("location_id", locationId)
  const have = new Set((existing ?? []).map((t) => t.label.toLowerCase()))
  const fresh = tasks.filter((t) => !have.has(t.label.toLowerCase()))
  if (fresh.length) await db.from("location_tasks").insert(fresh.map((t, i) => ({ org_id: org.id, location_id: locationId, label: t.label, quote_line_id: t.quote_line_id, position: (existing?.length ?? 0) + i })))
  revalidatePath(`/admin/steder/${locationId}`)
  redirect(`/admin/steder/${locationId}?hentet=${fresh.length}`)
}

export async function updateTask(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id", 64)
  const db = createAdminClient()
  if (formData.get("delete") === "1") await db.from("location_tasks").delete().eq("org_id", org.id).eq("id", id)
  else await db.from("location_tasks").update({ label: text(formData, "label"), area: text(formData, "area", 60) || null, position: Number(text(formData, "position", 6)) || 0, requires_photo: formData.get("requires_photo") === "on" }).eq("org_id", org.id).eq("id", id)
  revalidatePath("/admin/steder", "layout")
}

type TemplateItem = { label: string; area: string | null }

/** Saves this location's checklist as a reusable template. */
export async function saveChecklistTemplate(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const locationId = text(formData, "location_id", 64)
  await ownLocation(org.id, locationId)
  const name = text(formData, "name", 80)
  const db = createAdminClient()
  const { data: tasks } = await db.from("location_tasks").select("label, area").eq("org_id", org.id).eq("location_id", locationId).eq("active", true).order("position")
  if (!name) redirect(`/admin/steder/${locationId}?fejl=${encodeURIComponent("Giv skabelonen et navn.")}`)
  if (!tasks?.length) redirect(`/admin/steder/${locationId}?fejl=${encodeURIComponent("Tjeklisten er tom – der er ikke noget at gemme.")}`)
  const items: TemplateItem[] = tasks!.map((t) => ({ label: String(t.label), area: (t.area as string | null) ?? null }))
  const { data: same } = await db.from("checklist_templates").select("id").eq("org_id", org.id).eq("name", name).maybeSingle()
  if (same) await db.from("checklist_templates").update({ items, updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", same.id)
  else await db.from("checklist_templates").insert({ org_id: org.id, name, items })
  revalidatePath("/admin/steder", "layout")
  redirect(`/admin/steder/${locationId}?skabelon=${encodeURIComponent(name)}`)
}

/** Adds the tasks from a ready-made list ("std:<key>"), a template ("tpl:<id>") or from another location ("loc:<id>") to this location. Tasks already on the list are skipped. */
export async function applyChecklist(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const locationId = text(formData, "location_id", 64)
  await ownLocation(org.id, locationId)
  const source = text(formData, "source", 80)
  const replace = formData.get("replace") === "on"
  const [kind, id] = source.split(":")
  const db = createAdminClient()
  let items: TemplateItem[] = []
  if (kind === "tpl" && /^[0-9a-f-]{36}$/i.test(id ?? "")) {
    const { data } = await db.from("checklist_templates").select("items").eq("org_id", org.id).eq("id", id).maybeSingle()
    items = ((data?.items as TemplateItem[] | null) ?? []).filter((i) => i && typeof i.label === "string")
  } else if (kind === "loc" && /^[0-9a-f-]{36}$/i.test(id ?? "") && id !== locationId) {
    const { data } = await db.from("location_tasks").select("label, area").eq("org_id", org.id).eq("location_id", id).eq("active", true).order("position")
    items = (data ?? []).map((t) => ({ label: String(t.label), area: (t.area as string | null) ?? null }))
  }
  if (kind === "std") items = standardChecklists.find((c) => c.key === id)?.items ?? []
  if (!items.length) redirect(`/admin/steder/${locationId}?fejl=${encodeURIComponent("Vælg en skabelon eller et sted med en tjekliste.")}`)
  if (replace) await db.from("location_tasks").delete().eq("org_id", org.id).eq("location_id", locationId)
  const { data: existing } = await db.from("location_tasks").select("label").eq("org_id", org.id).eq("location_id", locationId)
  const have = new Set((existing ?? []).map((t) => String(t.label).toLowerCase()))
  const fresh = items.filter((i) => !have.has(i.label.toLowerCase())).slice(0, 200)
  if (fresh.length) await db.from("location_tasks").insert(fresh.map((i, n) => ({ org_id: org.id, location_id: locationId, label: i.label.slice(0, 200), area: i.area ? String(i.area).slice(0, 60) : null, position: (existing?.length ?? 0) + n })))
  revalidatePath(`/admin/steder/${locationId}`)
  redirect(`/admin/steder/${locationId}?hentet=${fresh.length}`)
}

export async function deleteChecklistTemplate(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id", 64)
  const locationId = text(formData, "location_id", 64)
  await createAdminClient().from("checklist_templates").delete().eq("org_id", org.id).eq("id", id)
  revalidatePath("/admin/steder", "layout")
  redirect(/^[0-9a-f-]{36}$/i.test(locationId) ? `/admin/steder/${locationId}` : "/admin/steder")
}
