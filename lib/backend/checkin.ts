import { createAdminClient } from "@/lib/supabase/admin"
import { geocodeAddress } from "@/lib/geo"
import { judge, type Boundary } from "@/lib/parcel"

export type Position = { lat: number; lng: number; accuracy: number } | null
export type Place = { id: string; name: string; address: string; lat: number | null; lng: number | null; radius_m: number; boundary: Boundary | null; require_gps: boolean; checkout_checklist: boolean; customer_id: string | null }

/** Positions come from the browser: only real coordinates are used, anything else counts as "no GPS". */
export function cleanPosition(pos: Position | undefined): Position {
  if (!pos) return null
  const lat = Number(pos.lat), lng = Number(pos.lng), accuracy = Number(pos.accuracy)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { lat, lng, accuracy: Number.isFinite(accuracy) ? Math.max(0, accuracy) : 0 }
}

/** A registration made offline arrives later with its own time: accepted up to 18 h back, never in the future. */
export function queuedTime(at?: string) {
  if (!at) return null
  const t = new Date(at).getTime()
  if (!Number.isFinite(t)) return null
  const now = Date.now()
  if (t > now + 60000 || t < now - 18 * 3600000) return null
  return now - t > 3 * 60000 ? new Date(Math.min(t, now)).toISOString() : null
}

/** The shift's location. A missing position is looked up from the address once and saved. */
export async function jobPlace(orgId: string, jobId: string): Promise<Place | null> {
  const db = createAdminClient()
  const { data } = await db.from("jobs").select("location:locations(id, name, address, lat, lng, radius_m, boundary, require_gps, checkout_checklist, customer_id)").eq("org_id", orgId).eq("id", jobId).maybeSingle()
  const loc = (data?.location as unknown as Place | null) ?? null
  if (!loc) return null
  if ((loc.lat === null || loc.lng === null) && loc.address) {
    const c = await geocodeAddress(loc.address)
    if (c) {
      await db.from("locations").update({ lat: c.lat, lng: c.lng, position_source: "address", updated_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", loc.id)
      loc.lat = c.lat
      loc.lng = c.lng
    }
  }
  return loc
}

/** Where the phone is compared to the location: distance to the ground and whether it counts as being there. */
export const placeFix = (place: Pick<Place, "lat" | "lng" | "radius_m" | "boundary"> | null, pos: Position) => (pos ? judge(place, pos.lat, pos.lng, pos.accuracy) : null)
