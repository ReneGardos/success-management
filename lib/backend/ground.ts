import { distanceToBoundary, fromGeoJson, insideBoundary, toUtm32, type Boundary } from "@/lib/parcel"

export type Ground = { boundary: Boundary; source: "matrikel" | "building"; label: string }
export type GroundResult = { ground: Ground | null; problem: string | null }

const WFS = "https://wfs.datafordeler.dk/MAT/MAT_WFS/1.0.0/WFS"
export const cadastreConfigured = () => Boolean(process.env.DATAFORDELER_API_KEY)

type Feature = { properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } }

/** One request to the cadastre (Matriklen) at Datafordeleren. The key never leaves the server and is kept out of errors. */
async function cadastre(layer: string, params: Record<string, string>): Promise<Feature[]> {
  const q = new URLSearchParams({ service: "WFS", version: "2.0.0", request: "GetFeature", typeNames: `mat_v001:${layer}`, outputFormat: "application/json", count: "200", ...params, apikey: process.env.DATAFORDELER_API_KEY ?? "" })
  const r = await fetch(`${WFS}?${q}`, { cache: "no-store", signal: AbortSignal.timeout(12000) }).catch(() => null)
  if (!r) throw new Error("Datafordeleren svarer ikke lige nu.")
  if (r.status === 401 || r.status === 403) throw new Error("Datafordeleren afviser API-nøglen.")
  const body = await r.text()
  if (!r.ok) throw new Error(`Datafordeleren svarede med fejl ${r.status}.`)
  try { return (JSON.parse(body) as { features?: Feature[] }).features ?? [] } catch { throw new Error("Datafordeleren svarede i et forkert format.") }
}

const quoted = (ids: string[]) => ids.map((i) => `'${i.replace(/'/g, "''")}'`).join(",")
const prop = (f: Feature | undefined, name: string) => { const k = Object.keys(f?.properties ?? {}).find((x) => x.toLowerCase() === name.toLowerCase()); const v = k ? f!.properties![k] : null; return v === null || v === undefined || v === "" ? null : String(v) }

/** The parcel under the point plus every other parcel of the same property within 400 m, so a company on several parcels is covered. */
async function parcels(lat: number, lng: number): Promise<Ground | null> {
  const [x, y] = toUtm32(lat, lng)
  const near = (await cadastre("lodflade_current", { bbox: [x - 20, y - 20, x + 20, y + 20].map((n) => n.toFixed(2)).join(",") }))
    .map((f) => ({ id: prop(f, "jordstykkeLokalId"), b: fromGeoJson(f.geometry) })).filter((f): f is { id: string | null; b: Boundary } => Boolean(f.b))
  // The address point can sit on the pavement: then the closest parcel within 20 m is used.
  const hit = near.find((f) => insideBoundary(f.b, lat, lng)) ?? near.map((f) => ({ ...f, d: distanceToBoundary(f.b, lat, lng) })).filter((f) => f.d <= 20).sort((a, b) => a.d - b.d)[0]
  if (!hit) return null
  if (!hit.id) return { boundary: hit.b, source: "matrikel", label: "Matrikel" }
  // The rest is a bonus: if it fails, the single parcel is still right.
  try {
    const [own] = await cadastre("jordstykke_current", { cql_filter: `id_lokalId IN (${quoted([hit.id])})` })
    const number = prop(own, "matrikelnummer")
    const label = number ? `Matrikel ${number}` : "Matrikel"
    const property = prop(own, "samletFastEjendomLokalId")
    const siblings = property ? (await cadastre("jordstykke_current", { cql_filter: `samletFastEjendomLokalId = '${property.replace(/'/g, "''")}'` })).map((f) => prop(f, "id_lokalId")).filter((v): v is string => Boolean(v)) : []
    const ids = [...new Set([hit.id, ...siblings])].slice(0, 60)
    const all = (await cadastre("lodflade_current", { cql_filter: `jordstykkeLokalId IN (${quoted(ids)})` })).map((f) => fromGeoJson(f.geometry)).filter((b): b is Boundary => b !== null && distanceToBoundary(b, lat, lng) <= 400)
    if (all.length > 60 || !all.some((b) => distanceToBoundary(b, lat, lng) <= 20)) return { boundary: hit.b, source: "matrikel", label }
    return { boundary: all.flat(), source: "matrikel", label: all.length > 1 ? `${label} + ${all.length - 1} på samme ejendom` : label }
  } catch {
    return { boundary: hit.b, source: "matrikel", label: "Matrikel" }
  }
}

/** Without the cadastre: the outline of the building itself from OpenStreetMap. */
async function building(lat: number, lng: number): Promise<Ground | null> {
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&polygon_geojson=1&lat=${lat}&lon=${lng}`, { headers: { "User-Agent": "SuccessManagement/1.0 (rene@successcleaningaps.dk)", "Accept-Language": "da" }, cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null)
  if (!r?.ok) return null
  const d = (await r.json().catch(() => null)) as { category?: string; geojson?: { type?: string; coordinates?: unknown } } | null
  // Roads, districts and towns are also areas: only things a company can be in are accepted.
  if (!d || !["building", "shop", "office", "amenity", "tourism", "healthcare", "leisure", "industrial", "craft"].includes(d.category ?? "")) return null
  const b = fromGeoJson(d.geojson)
  return b && distanceToBoundary(b, lat, lng) <= 20 ? { boundary: b, source: "building", label: "Bygningens omrids" } : null
}

/** The company's ground around a point: the cadastre first, otherwise the building. */
export async function findGround(lat: number, lng: number): Promise<GroundResult> {
  let problem: string | null = null
  if (cadastreConfigured()) {
    try {
      const g = await parcels(lat, lng)
      if (g) return { ground: g, problem: null }
      problem = "Der er ingen matrikel ved punktet."
    } catch (e) { problem = e instanceof Error ? e.message : "Matriklen kunne ikke hentes." }
  } else problem = "Matriklen er ikke slået til endnu (mangler nøgle til Datafordeleren)."
  return { ground: await building(lat, lng), problem }
}
