"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { todayLocal } from "@/lib/time"
import { geocodeAddress, searchAddresses, type AddressHit } from "@/lib/geo"
import { findGround } from "@/lib/backend/ground"
import { cleanBoundary, distanceToBoundary, type Boundary } from "@/lib/parcel"
import { clearedColumns, createFromAddress, profileForText, registerColumns, type Created, type NewPlace } from "@/lib/backend/locations"
import { isId, officialAddress, propertyProfile } from "@/lib/backend/registers"
import { EDITABLE, mergeProperty, propertyColumns, type PropertyData } from "@/lib/property"

const back = "/admin/steder"
const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim()

export async function saveLocation(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id")
  const name = text(formData, "name")
  const address = text(formData, "address")
  const own = isId(id) ? `${back}/${id}` : back
  if (!name || !address) redirect(`${own}?fejl=${encodeURIComponent("Udfyld navn og adresse.")}`)

  const db = createAdminClient()
  const { data: existing } = id ? await db.from("locations").select("address, lat, lng, position_source, boundary_source").eq("org_id", org.id).eq("id", id).maybeSingle() : { data: null }
  const current = existing && existing.lat !== null && existing.lng !== null ? { lat: existing.lat as number, lng: existing.lng as number } : null
  // A point set by hand (map or phone) is never moved by an edit to the address text, and a failed lookup never removes a point.
  const keep = current && (existing!.address === address || existing!.position_source === "map" || existing!.position_source === "phone")
  // The official register first; OpenStreetMap only when the register does not know exactly one such address.
  const newAddress = !existing || existing.address !== address
  const official = newAddress ? await profileForText(address) : null
  const found = keep ? null : official ? { lat: official.address.lat, lng: official.address.lng } : await geocodeAddress(address)
  const coords = keep ? current : found ?? current

  const customerId = text(formData, "customer_id")
  const { data: customer } = /^[0-9a-f-]{36}$/i.test(customerId) ? await db.from("customers").select("id").eq("org_id", org.id).eq("id", customerId).maybeSingle() : { data: null }

  // New point → new ground. A location that has a point but no ground yet gets one too.
  const moved = Boolean(coords && (!current || current.lat !== coords.lat || current.lng !== coords.lng || !existing!.boundary_source))
  const ground = coords && moved ? (await findGround(coords.lat, coords.lng)).ground : null

  // "1.250,50" and "1250.50" both mean the same.
  const priceText = text(formData, "billing_price").replace(/\s|kr\.?/gi, "")
  const price = priceText ? Number(priceText.includes(",") ? priceText.replace(/\./g, "").replace(",", ".") : priceText) : null
  if (price !== null && !(price >= 0 && price < 1_000_000)) redirect(`${own}?fejl=${encodeURIComponent("Skriv prisen som et tal, fx 450 eller 450,50.")}`)
  const billingFrom = text(formData, "billing_from")

  const row = {
    name,
    billing_price: price,
    billing_unit: price === null ? null : text(formData, "billing_unit") === "hour" ? "hour" : "visit",
    // Without a date only visits from today count: older ones may have been invoiced by hand.
    billing_from: price === null ? null : /^\d{4}-\d{2}-\d{2}$/.test(billingFrom) ? billingFrom : todayLocal(),
    address,
    lat: coords?.lat ?? null,
    lng: coords?.lng ?? null,
    ...(found ? { position_source: "address", geocoding_status: official ? "official" : "openstreetmap" } : coords ? {} : { geocoding_status: "missing" }),
    ...(newAddress ? (official ? registerColumns(official) : clearedColumns) : {}),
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
  const { data: saved, error } = await (id ? db.from("locations").update(row).eq("org_id", org.id).eq("id", id) : db.from("locations").insert({ ...row, org_id: org.id })).select("id").maybeSingle()
  if (error || !saved) redirect(`${own}?fejl=${encodeURIComponent(error?.message ?? "Stedet findes ikke.")}`)
  revalidatePath("/admin", "layout")
  redirect(`${back}/${saved!.id}?gemt=${!coords ? "uden-position" : moved && !ground ? "uden-grund" : "1"}`)
}

/** "Godkend og opret" on the address card. */
export async function createSmartLocation(n: NewPlace): Promise<Created> {
  const { org } = await requireRoleAction(["admin"])
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "")
  if (!isId(n?.addressId) || (n.customerId && !isId(n.customerId))) return { ok: false, message: "Vælg en adresse først." }
  const p = n.point && Number.isFinite(n.point.lat) && Number.isFinite(n.point.lng) ? { lat: Number(n.point.lat), lng: Number(n.point.lng) } : null
  const r = await createFromAddress(org.id, { addressId: n.addressId, name: s(n.name, 160), customerId: n.customerId || null, contactName: s(n.contactName, 120), contactPhone: s(n.contactPhone, 40), checklist: s(n.checklist, 20), point: p, allowDuplicate: n.allowDuplicate === true })
  if (r.ok) revalidatePath("/admin", "layout")
  return r
}

/** Fetches the facts again from the registers. What a person has corrected is kept. */
export async function refreshProperty(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id")
  const db = createAdminClient()
  const { data: loc } = isId(id) ? await db.from("locations").select("address, address_id, property_data, lat, lng").eq("org_id", org.id).eq("id", id).maybeSingle() : { data: null }
  if (!loc) redirect(back)
  const here = `${back}/${id}`
  const known = loc!.address_id ? await officialAddress(String(loc!.address_id)) : null
  const profile = known ? await propertyProfile(known) : await profileForText(String(loc!.address))
  if (!profile) redirect(`${here}?fejl=${encodeURIComponent("Adressen blev ikke fundet entydigt i adresseregisteret. Ret adressen på stedet, så den har postnummer og by.")}`)
  const property = mergeProperty((loc!.property_data ?? {}) as PropertyData, profile!.property)
  const cols = registerColumns({ ...profile!, property })
  const { error } = await db.from("locations").update({
    ...cols, ...(loc!.lat === null ? { lat: profile!.address.lat, lng: profile!.address.lng, position_source: "address", geocoding_status: "official" } : {}), updated_at: new Date().toISOString(),
  }).eq("org_id", org.id).eq("id", id)
  if (error) redirect(`${here}?fejl=${encodeURIComponent("Oplysningerne blev ikke gemt.")}`)
  revalidatePath("/admin", "layout")
  redirect(`${here}?ejendom=${profile!.problems.length ? encodeURIComponent(profile!.problems.join(" ")) : "ok"}`)
}

/** Corrections made by hand: they are marked as confirmed and survive later lookups. */
export async function saveProperty(formData: FormData) {
  const { org, fullName } = await requireRoleAction(["admin"])
  const id = text(formData, "id")
  const db = createAdminClient()
  const { data: loc } = isId(id) ? await db.from("locations").select("property_data").eq("org_id", org.id).eq("id", id).maybeSingle() : { data: null }
  if (!loc) redirect(back)
  const data = { ...((loc!.property_data ?? {}) as PropertyData) }
  const at = new Date().toISOString()
  for (const k of EDITABLE) {
    const raw = text(formData, k).slice(0, 120)
    const value = k === "building_type" ? raw || null : raw ? Math.round(Number(raw.replace(/\./g, "").replace(",", "."))) : null
    if (typeof value === "number" && !(value >= 0 && value < 100_000_000)) redirect(`${back}/${id}?fejl=${encodeURIComponent("Skriv hele tal uden bogstaver.")}`)
    if (value === (data[k]?.value ?? null)) continue
    data[k] = value === null ? { value: null, status: "missing", source: null, at } : { value, status: "confirmed", source: `Rettet af ${fullName || "kontoret"}`, at }
  }
  const { error } = await db.from("locations").update({ property_data: data, ...propertyColumns(data), updated_at: at }).eq("org_id", org.id).eq("id", id)
  revalidatePath("/admin", "layout")
  redirect(`${back}/${id}?${error ? `fejl=${encodeURIComponent("Rettelsen blev ikke gemt.")}` : "ejendom=ok"}`)
}

/** Saves the check-in area from the map: the point, the circle and the ground the admin has seen and approved. */
export async function saveArea(id: string, a: { lat: number; lng: number; radius: number; boundary: Boundary | null; source: string | null; label: string | null }) {
  const { org } = await requireRoleAction(["admin"])
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isFinite(a.lat) || !Number.isFinite(a.lng) || Math.abs(a.lat) > 90 || Math.abs(a.lng) > 180) return { ok: false }
  const boundary = a.boundary?.length ? cleanBoundary(a.boundary) : null
  if (a.boundary?.length && !boundary) return { ok: false }
  const source = boundary ? (["matrikel", "building", "drawn"].includes(a.source ?? "") ? a.source : "drawn") : null
  const { error } = await createAdminClient().from("locations").update({ lat: a.lat, lng: a.lng, position_source: "map", geocoding_status: "manual", radius_m: Math.min(2000, Math.max(50, Math.round(Number(a.radius)) || 200)), boundary, boundary_source: source, boundary_label: boundary ? (a.label ?? "").slice(0, 120) || null : null, updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", id)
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
  const { error } = await db.from("locations").update({ lat, lng, position_source: "phone", geocoding_status: "manual", ...(keep ? {} : { boundary: ground?.boundary ?? null, boundary_source: ground?.source ?? null, boundary_label: ground?.label ?? null }), updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", id)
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
  revalidatePath("/admin", "layout")
}

/** New QR token for a location (old printed signs stop working). */
export async function renewQr(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = String(formData.get("id") ?? "")
  const { randomBytes } = await import("node:crypto")
  await createAdminClient().from("locations").update({ qr_token: randomBytes(12).toString("hex") }).eq("org_id", org.id).eq("id", id)
  revalidatePath(`/admin/steder/${id}/qr`)
}
