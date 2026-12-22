/** Distance in metres between two coordinates. */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = 6371000
  const toRad = (v: number) => (v * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * r * Math.asin(Math.sqrt(a)))
}

/** Used when the ground is not known: the radius plus the phone's own inaccuracy (max 50 m). */
export const allowedDistance = (radius: number | null | undefined, accuracy: number | null | undefined) => (radius ?? 200) + Math.min(50, Math.max(0, Math.round(accuracy ?? 0)))

/** Stored verdict from check-in/out when there is one, otherwise the old circle rule. Null distance: no position. */
export const wasInside = (inside: boolean | null | undefined, distance: number | null | undefined, radius: number | null | undefined, accuracy: number | null | undefined) => inside ?? (distance === null || distance === undefined ? null : distance <= allowedDistance(radius, accuracy))

export const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(m)} m`)

export type AddressHit = { label: string; lat: number; lng: number }

/** Address candidates for the admin to choose from (OpenStreetMap). Runs on a button press, never while typing. */
export async function searchAddresses(query: string): Promise<AddressHit[]> {
  const q = query.trim().slice(0, 200)
  if (q.length < 4) return []
  try {
    const response = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=dk&q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": "SuccessManagement/1.0 (rene@successcleaningaps.dk)", "Accept-Language": "da" },
      cache: "no-store",
    })
    if (!response.ok) return []
    const rows = (await response.json()) as { lat: string; lon: string; display_name: string }[]
    return rows.map((r) => ({ label: r.display_name.replace(/, Danmark$/, ""), lat: Number(r.lat), lng: Number(r.lon) })).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng))
  } catch {
    return []
  }
}

/**
 * Looks up coordinates for a Danish address via OpenStreetMap. Returns null if not found.
 * Without a postcode the same street name exists in many towns, so nothing is guessed: the point is set on the map instead.
 */
export async function geocodeAddress(address: string): Promise<{ lat: number; lng: number } | null> {
  if (!/\b\d{4}\b/.test(address)) return null
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=dk&q=${encodeURIComponent(address)}`
    const response = await fetch(url, {
      headers: { "User-Agent": "SuccessManagement/1.0 (rene@successcleaningaps.dk)", "Accept-Language": "da" },
      cache: "no-store",
    })
    if (!response.ok) return null
    const results = (await response.json()) as { lat: string; lon: string }[]
    if (!results[0]) return null
    return { lat: Number(results[0].lat), lng: Number(results[0].lon) }
  } catch {
    return null
  }
}

export const mapsLink = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
