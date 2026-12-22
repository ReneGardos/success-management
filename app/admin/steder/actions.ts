"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { geocodeAddress, searchAddresses, type AddressHit } from "@/lib/geo"
import { findGround } from "@/lib/backend/ground"
import { cleanBoundary, distanceToBoundary, type Boundary } from "@/lib/parcel"

const back = "/admin/steder"
const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim()

export async function saveLocation(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id")
  const name = text(formData, "name")
  const address = text(formData, "address")
  if (!name || !address) redirect(`${back}?fejl=${encodeURIComponent("Udfyld navn og adresse.")}`)

  const db = createAdminClient()
  const { data: existing } = id ? await db.from("locations").select("address, lat, lng, position_source, boundary_source").eq("org_id", org.id).eq("id", id).maybeSingle() : { data: null }
  const current = existing && existing.lat !== null && existing.lng !== null ? { lat: existing.lat as number, lng: existing.lng as number } : null
  // A point set by hand (map or phone) is never moved by an edit to the address text, and a failed lookup never removes a point.
  const keep = current && (existing!.address === address || existing!.position_source === "map" || existing!.position_source === "phone")
  const found = keep ? null : await geocodeAddress(address)
  const coords = keep ? current : found ?? current

  const customerId = text(formData, "customer_id")
  const { data: customer } = /^[0-9a-f-]{36}$/i.test(customerId) ? await db.from("customers").select("id").eq("org_id", org.id).eq("id", customerId).maybeSingle() : { data: null }

  // New point → new ground. A location that has a point but no ground yet gets one too.
  const moved = Boolean(coords && (!current || current.lat !== coords.lat || current.lng !== coords.lng || !existing!.boundary_source))
  const ground = coords && moved ? (await findGround(coords.lat, coords.lng)).ground : null

  const row = {
    name,
    address,
    lat: coords?.lat ?? null,
    lng: coords?.lng ?? null,
    ...(found ? { position_source: "address" } : {}),
    ...(moved ? { boundary: ground?.boundary ?? null, boundary_source: ground?.source ?? null, boundary_label: ground?.label ?? null } : {}),
    customer_id: customer?.id ?? null,
    checkout_checklist: text(formData, "checkout_checklist") === "on",
    radius_m: Math.min(2000, Math.max(50, Number(text(formData, "radius_m")) || 200)),
    contact_name: text(formData, "contact_name") || null,
    contact_phone: text(formData, "contact_phone") || null,
    access_notes: text(formData, "access_notes") || null,
    require_gps: text(formData, "require_gps") === "on",
    door_code: text(formData, "door_code").slice(0, 60) || null,
    alarm_code: text(formData, "alarm_code").slice(0, 200) || null,
    key_info: text(formData, "key_info").slice(0, 500) || null,
    parking_info: text(formData, "parking_info").slice(0, 500) || null,
    instructions: text(formData, "instructions").slice(0, 4000) || null,
    updated_at: new Date().toISOString(),
  }
  const { error } = id ? await db.from("locations").update(row).eq("org_id", org.id).eq("id", id) : await db.from("locations").insert({ ...row, org_id: org.id })
  if (error) redirect(`${back}?fejl=${encodeURIComponent(error.message)}`)
  revalidatePath("/admin", "layout")
  redirect(`${back}?gemt=${!coords ? "uden-position" : moved && !ground ? "uden-grund" : "1"}`)
}

/** Saves the check-in area from the map: the point, the circle and the ground the admin has seen and approved. */
export async function saveArea(id: string, a: { lat: number; lng: number; radius: number; boundary: Boundary | null; source: string | null; label: string | null }) {
  const { org } = await requireRoleAction(["admin"])
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isFinite(a.lat) || !Number.isFinite(a.lng) || Math.abs(a.lat) > 90 || Math.abs(a.lng) > 180) return { ok: false }
  const boundary = a.boundary?.length ? cleanBoundary(a.boundary) : null
  if (a.boundary?.length && !boundary) return { ok: false }
  const source = boundary ? (["matrikel", "building", "drawn"].includes(a.source ?? "") ? a.source : "drawn") : null
  const { error } = await createAdminClient().from("locations").update({ lat: a.lat, lng: a.lng, position_source: "map", radius_m: Math.min(2000, Math.max(50, Math.round(Number(a.radius)) || 200)), boundary, boundary_source: source, boundary_label: boundary ? (a.label ?? "").slice(0, 120) || null : null, updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", id)
  revalidatePath("/admin", "layout")
  return { ok: !error }
}

/** "Brug min position": the phone stands at the location, so the ground around it is fetched too. */
export async function setLocationPosition(id: string, lat: number, lng: number) {
  const { org } = await requireRoleAction(["admin"])
  if (!id || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false, ground: null as string | null }
  const db = createAdminClient()
  const { data: loc } = await db.from("locations").select("boundary, boundary_label").eq("org_id", org.id).eq("id", id).maybeSingle()
  if (!loc) return { ok: false, ground: null }
  // Standing on the ground that is already saved: keep it (it may be drawn by hand).
  const keep = loc.boundary && distanceToBoundary(loc.boundary as Boundary, lat, lng) <= 30
  const ground = keep ? null : (await findGround(lat, lng)).ground
  const { error } = await db.from("locations").update({ lat, lng, position_source: "phone", ...(keep ? {} : { boundary: ground?.boundary ?? null, boundary_source: ground?.source ?? null, boundary_label: ground?.label ?? null }), updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", id)
  revalidatePath("/admin", "layout")
  return { ok: !error, ground: keep ? (loc.boundary_label as string | null) : ground?.label ?? null }
}

/** The ground around a point on the map. */
export async function lookupGround(lat: number, lng: number) {
  await requireRoleAction(["admin"])
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ground: null, problem: "Ugyldigt punkt." }
  return findGround(lat, lng)
}

/** "Find": the company by name, by the location's address and by the linked customer's address, best guess first. */
export async function findCompany(id: string, query: string): Promise<AddressHit[]> {
  const { org } = await requireRoleAction(["admin"])
  const q = String(query ?? "").trim().slice(0, 200)
  const { data: loc } = /^[0-9a-f-]{36}$/i.test(id) ? await createAdminClient().from("locations").select("name, address, customer:customers(name, company, address)").eq("org_id", org.id).eq("id", id).maybeSingle() : { data: null }
  const c = loc?.customer as unknown as { name: string; company: string | null; address: string | null } | null
  const town = (loc?.address ?? "").match(/\b\d{4}\b.*$/)?.[0] ?? ""
  const tries = [...new Set([q, c?.address ?? "", `${c?.company || c?.name || loc?.name || ""} ${town}`].map((t) => t.trim()).filter((t) => t.length >= 4))].slice(0, 3)
  const hits = new Map<string, AddressHit>()
  for (const t of tries) {
    for (const h of await searchAddresses(t)) { const key = `${h.lat.toFixed(4)},${h.lng.toFixed(4)}`; if (!hits.has(key)) hits.set(key, h) }
    if (hits.size >= 5) break
  }
  return [...hits.values()].slice(0, 8)
}

export async function toggleLocation(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id")
  const active = text(formData, "active") === "true"
  await createAdminClient().from("locations").update({ active, updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", id)
  revalidatePath(back)
}

/** New QR token for a location (old printed signs stop working). */
export async function renewQr(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = String(formData.get("id") ?? "")
  const { randomBytes } = await import("node:crypto")
  await createAdminClient().from("locations").update({ qr_token: randomBytes(12).toString("hex") }).eq("org_id", org.id).eq("id", id)
  revalidatePath(`/admin/steder/${id}/qr`)
}
