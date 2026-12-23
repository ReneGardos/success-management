import { createAdminClient } from "@/lib/supabase/admin"
import { sameAddress } from "@/lib/address"
import { distanceMeters } from "@/lib/geo"
import { propertyColumns, type PropertyData } from "@/lib/property"
import { exactAddress, officialAddress, propertyProfile, type OfficialAddress, type Profile } from "@/lib/backend/registers"
import { standardChecklists } from "@/lib/standard-checklists"

export type Place = { id: string; name: string; address: string; lat: number | null; lng: number | null; address_id: string | null; active: boolean; customer_id: string | null }
export type NearPlace = { id: string; name: string; address: string; lat: number; lng: number; metres: number }

export async function loadPlaces(orgId: string, activeOnly = false): Promise<Place[]> {
  let q = createAdminClient().from("locations").select("id, name, address, lat, lng, address_id, active, customer_id").eq("org_id", orgId).order("name").limit(1000)
  if (activeOnly) q = q.eq("active", true)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return (data ?? []) as Place[]
}

/** Locations that probably are the same place: same official address, same written address, or a point within 15 m. */
export const findDuplicates = (places: Place[], a: Pick<OfficialAddress, "id" | "label" | "lat" | "lng">) =>
  places.filter((p) => p.address_id === a.id || sameAddress(p.address, a.label) || (!p.address_id && p.lat !== null && p.lng !== null && distanceMeters(a.lat, a.lng, p.lat, p.lng) <= 15))

export const nearest = (places: Place[], at: { lat: number; lng: number }, maxM = 10000, skip?: string): NearPlace[] =>
  places.filter((p) => p.id !== skip && p.lat !== null && p.lng !== null)
    .map((p) => ({ id: p.id, name: p.name, address: p.address, lat: p.lat!, lng: p.lng!, metres: distanceMeters(at.lat, at.lng, p.lat!, p.lng!) }))
    .filter((p) => p.metres <= maxM).sort((a, b) => a.metres - b.metres)

/** Everything from the registers, as columns on the location. */
export const registerColumns = (p: Pick<Profile, "address" | "property" | "cadastral" | "at">) => ({
  address_id: p.address.id, postal_code: p.address.postalCode || null, city: p.address.city || null,
  municipality_code: p.address.municipalityCode, municipality_name: p.address.municipalityName,
  cadastral_number: p.cadastral.number, cadastral_district: p.cadastral.district,
  ...propertyColumns(p.property), property_data: p.property, property_data_updated_at: p.at,
})
/** The address was changed to something the register does not know: the old facts belong to another property. */
export const clearedColumns = { address_id: null, postal_code: null, city: null, municipality_code: null, municipality_name: null, cadastral_number: null, cadastral_district: null, land_area_m2: null, building_area_m2: null, building_type: null, building_year: null, floors: null, property_data: {} as PropertyData, property_data_updated_at: null }

export async function profileForText(address: string) {
  const a = await exactAddress(address)
  return a ? propertyProfile(a) : null
}

export type NewPlace = { addressId: string; name: string; customerId?: string | null; contactName?: string | null; contactPhone?: string | null; checklist?: string | null; point?: { lat: number; lng: number } | null; allowDuplicate?: boolean }
export type Created = { ok: true; id: string; name: string; tasks: number } | { ok: false; message: string; duplicate?: { id: string; name: string } }

/**
 * Creates a location from an official address after a person has approved it. The facts are fetched again here:
 * nothing about the property is taken from the browser or from the language model.
 */
export async function createFromAddress(orgId: string, n: NewPlace): Promise<Created> {
  const address = await officialAddress(n.addressId)
  if (!address) return { ok: false, message: "Adressen kunne ikke hentes. Prøv igen, eller opret stedet manuelt." }
  const db = createAdminClient()
  if (!n.allowDuplicate) {
    const [twin] = findDuplicates(await loadPlaces(orgId), address)
    if (twin) return { ok: false, message: `Der findes allerede et sted på adressen: ${twin.name}${twin.active ? "" : " (inaktivt)"}.`, duplicate: { id: twin.id, name: twin.name } }
  }
  const { data: customer } = n.customerId ? await db.from("customers").select("id, name, company, contact_name, phone").eq("org_id", orgId).eq("id", n.customerId).maybeSingle() : { data: null }
  if (n.customerId && !customer) return { ok: false, message: "Kunden findes ikke." }
  // A marker moved far away is most likely a slip, not a correction.
  const moved = n.point && distanceMeters(n.point.lat, n.point.lng, address.lat, address.lng) > 1 ? n.point : null
  if (moved && distanceMeters(moved.lat, moved.lng, address.lat, address.lng) > 2000) return { ok: false, message: "Markøren står mere end 2 km fra adressen. Flyt den tættere på." }
  const p = await propertyProfile(address, moved ?? undefined)
  const at = moved ?? address
  const name = n.name.trim().slice(0, 160) || customer?.company || customer?.name || `${address.street} ${address.number}`
  const { data, error } = await db.from("locations").insert({
    org_id: orgId, name, address: address.label, lat: at.lat, lng: at.lng, position_source: moved ? "map" : "address",
    geocoding_status: moved ? "manual" : "official", verification_status: "approved", customer_id: customer?.id ?? null,
    contact_name: n.contactName?.trim().slice(0, 120) || customer?.contact_name || null, contact_phone: n.contactPhone?.trim().slice(0, 40) || customer?.phone || null,
    boundary: p.ground?.boundary ?? null, boundary_source: p.ground?.source ?? null, boundary_label: p.ground?.label ?? null,
    ...registerColumns(p),
  }).select("id").single()
  if (error || !data) { console.error("[locations] insert failed", error?.message); return { ok: false, message: "Stedet blev ikke gemt. Prøv igen." } }
  const list = standardChecklists.find((c) => c.key === n.checklist)
  const { error: taskError } = list ? await db.from("location_tasks").insert(list.items.map((t, i) => ({ org_id: orgId, location_id: data.id, label: t.label, area: t.area, position: i }))) : { error: null }
  return { ok: true, id: String(data.id), name, tasks: list && !taskError ? list.items.length : 0 }
}

