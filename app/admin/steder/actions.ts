"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { geocodeAddress, searchAddresses } from "@/lib/geo"

const back = "/admin/steder"
const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim()

export async function saveLocation(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const id = text(formData, "id")
  const name = text(formData, "name")
  const address = text(formData, "address")
  if (!name || !address) redirect(`${back}?fejl=${encodeURIComponent("Udfyld navn og adresse.")}`)

  const db = createAdminClient()
  const { data: existing } = id ? await db.from("locations").select("address, lat, lng, position_source").eq("org_id", org.id).eq("id", id).maybeSingle() : { data: null }
  const current = existing && existing.lat !== null && existing.lng !== null ? { lat: existing.lat as number, lng: existing.lng as number } : null
  // A point set by hand (map or phone) is never moved by an edit to the address text, and a failed lookup never removes a point.
  const keep = current && (existing!.address === address || existing!.position_source === "map" || existing!.position_source === "phone")
  const found = keep ? null : await geocodeAddress(address)
  const coords = keep ? current : found ?? current

  const customerId = text(formData, "customer_id")
  const { data: customer } = /^[0-9a-f-]{36}$/i.test(customerId) ? await db.from("customers").select("id").eq("org_id", org.id).eq("id", customerId).maybeSingle() : { data: null }

  const row = {
    name,
    address,
    lat: coords?.lat ?? null,
    lng: coords?.lng ?? null,
    ...(found ? { position_source: "address" } : {}),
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
  redirect(`${back}?gemt=${coords ? "1" : "uden-position"}`)
}

/** Saves the point (and radius) for check-in: from the map, or from the phone when standing on site. */
export async function setLocationPosition(id: string, lat: number, lng: number, source: "map" | "phone" = "phone", radius?: number) {
  const { org } = await requireRoleAction(["admin"])
  if (!id || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false }
  const { error } = await createAdminClient().from("locations").update({ lat, lng, position_source: source === "map" ? "map" : "phone", ...(radius && Number.isFinite(radius) ? { radius_m: Math.min(2000, Math.max(50, Math.round(radius))) } : {}), updated_at: new Date().toISOString() }).eq("org_id", org.id).eq("id", id)
  revalidatePath(back)
  return { ok: !error }
}

/** "Find på kortet": address candidates for the map. */
export async function findAddress(query: string) {
  await requireRoleAction(["admin"])
  return searchAddresses(String(query ?? ""))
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
