import { cleanQuery, municipalityCodeFor, municipalityName, parseLabel, rankHits, splitAddress, type OfficialHit } from "@/lib/address"
import { areaOf, distanceToBoundary, fromUtm32 } from "@/lib/parcel"
import { fromBuildings, type Building, type PropertyData, type PropertyField } from "@/lib/property"
import { cadastreConfigured, findGround, type Ground } from "@/lib/backend/ground"

/**
 * The Danish public registers, looked up from the server only.
 * - Adressevælger (Klimadatastyrelsen): address search and lookup in DAR. Replaced DAWA, which closed on 1 October 2026.
 * - Datafordeleren GraphQL (DAR, MAT, BBR): parcel and buildings. Needs the free key DATAFORDELER_API_KEY.
 * Everything here may fail or be missing without stopping a location from being created by hand.
 */
const ADDRESSES = "https://adressevaelger.dk"
/** The shared token Klimadatastyrelsen published until it introduces its own users. ADRESSEVAELGER_TOKEN overrides it. */
const token = () => process.env.ADRESSEVAELGER_TOKEN || "adressevaelger123"
export const registersConfigured = cadastreConfigured
export const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

export type OfficialAddress = { id: string; label: string; street: string; number: string; postalCode: string; city: string; municipalityCode: string | null; municipalityName: string | null; lat: number; lng: number }
export type SearchResult = { hits: OfficialHit[]; streets: string[]; exact: OfficialHit | null; townMissed: boolean; problem: string | null }

type Found = { type?: string; id?: string; titel?: string; vejnavn?: string; vejNavn?: string; husnummer?: string }
async function ask(params: Record<string, string>): Promise<Found[]> {
  const r = await fetch(`${ADDRESSES}/husnumre/soeg?${new URLSearchParams({ ...params, max: "200", token: token() })}`, { cache: "no-store", signal: AbortSignal.timeout(6000) })
  if (!r.ok) throw new Error(`status ${r.status}`)
  const d = (await r.json()) as { status?: string; fund?: Found[] }
  if (d.status !== "ok" || !Array.isArray(d.fund)) throw new Error("unexpected answer")
  return d.fund
}
const toHits = (found: Found[]): OfficialHit[] => found.filter((f) => f.type === "husnummer" && isId(f.id) && f.titel).map((f) => ({ id: f.id!, label: f.titel!, street: f.vejnavn ?? "", number: f.husnummer ?? "", ...parseLabel(f.titel!) }))

/** Search while typing. Accepts "Danmarksgade 31, 7430 Ikast", "Bredgade 20 i Herning" and whole spoken commands. */
export async function searchOfficial(text: string): Promise<SearchResult> {
  const none: SearchResult = { hits: [], streets: [], exact: null, townMissed: false, problem: null }
  const q = cleanQuery(text)
  if (q.length < 3) return none
  const p = splitAddress(q)
  const query = p.number ? `${p.street} ${p.number}${p.postalCode ? `, ${p.postalCode} ${p.town}` : ""}`.trim() : q
  try {
    let found = await ask({ tekst: query })
    // A misspelt town after a right postcode must not hide the address.
    if (!found.length && p.number && p.postalCode) found = await ask({ tekst: `${p.street} ${p.number}` })
    let ranked = rankHits(toHits(found), q)
    // Common street names exist in more towns than one answer holds: ask again inside the municipality.
    const code = ranked.townMissed && p.town ? municipalityCodeFor(p.town) : null
    if (code) {
      const again = rankHits(toHits(await ask({ tekst: `${p.street} ${p.number}`, kommunekode: code })), `${p.street} ${p.number}`)
      if (again.hits.length) ranked = again
    }
    const streets = [...new Set(found.filter((f) => f.type === "vejnavn" && f.titel).map((f) => f.titel!))].slice(0, 6)
    return { hits: ranked.hits.slice(0, 8), streets, exact: ranked.exact, townMissed: ranked.townMissed, problem: null }
  } catch (e) {
    console.error("[registers] address search failed", e instanceof Error ? e.message : "?")
    // The shared token stops working when the register gets its own users. Say so, instead of "try again".
    const refused = e instanceof Error && /^status 40[13]$/.test(e.message)
    return { ...none, problem: refused ? "Adresseregisteret kræver nu en nøgle (ADRESSEVAELGER_TOKEN i Vercel). Stedet kan oprettes uden opslag." : "Adresseregisteret svarer ikke lige nu. Stedet kan oprettes uden opslag." }
  }
}

type RawAddress = { status?: string; husnummer?: { id_lokalid?: string; husnummertekst?: string; adgangsadressebetegnelse?: string; vejnavn?: string; adgangspunkt?: { koordinater?: { x?: number; y?: number } }; postnummer?: { navn?: string; postnr?: string }; navngivenvejkommunedel?: { kommune?: string } } }

/** One address by its official id, with position and municipality. */
export async function officialAddress(id: string): Promise<OfficialAddress | null> {
  if (!isId(id)) return null
  try {
    const r = await fetch(`${ADDRESSES}/husnumre/${id}?${new URLSearchParams({ token: token() })}`, { cache: "no-store", signal: AbortSignal.timeout(6000) })
    if (!r.ok) return null
    const h = ((await r.json()) as RawAddress).husnummer
    const { x, y } = h?.adgangspunkt?.koordinater ?? {}
    if (!h?.adgangsadressebetegnelse || typeof x !== "number" || typeof y !== "number") return null
    const [lng, lat] = fromUtm32(x, y)
    if (!(lat > 54 && lat < 58.5 && lng > 7 && lng < 16)) return null
    const code = h.navngivenvejkommunedel?.kommune ?? null
    return { id: id.toLowerCase(), label: h.adgangsadressebetegnelse, street: h.vejnavn ?? "", number: h.husnummertekst ?? "", postalCode: h.postnummer?.postnr ?? "", city: h.postnummer?.navn ?? "", municipalityCode: code, municipalityName: municipalityName(code), lat: Math.round(lat * 1e7) / 1e7, lng: Math.round(lng * 1e7) / 1e7 }
  } catch (e) {
    console.error("[registers] address lookup failed", e instanceof Error ? e.message : "?")
    return null
  }
}

/** The one official address that fits everything that was written, or null. Nothing is guessed. */
export async function exactAddress(text: string) {
  const { exact } = await searchOfficial(text)
  return exact ? officialAddress(exact.id) : null
}

/** The official address nearest to a phone. OpenStreetMap names the street, the register confirms the address. */
export async function addressNear(lat: number, lng: number): Promise<SearchResult> {
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${lat}&lon=${lng}`, { headers: { "User-Agent": "SuccessManagement/1.0 (rene@successcleaningaps.dk)", "Accept-Language": "da" }, cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null)
  const a = r?.ok ? ((await r.json().catch(() => null)) as { address?: { road?: string; house_number?: string; postcode?: string } } | null)?.address : null
  if (!a?.road) return { hits: [], streets: [], exact: null, townMissed: false, problem: "Der blev ikke fundet en adresse her. Skriv den i stedet." }
  // The answer can carry several numbers ("12;14"): the first is enough to find the right place.
  return searchOfficial(`${a.road} ${(a.house_number ?? "").split(/[;,]/)[0]}, ${a.postcode ?? ""}`)
}

// ------------------------------------------------------------------ Datafordeleren (GraphQL)

const working = new Map<string, string>()
/** The registers retire old versions with 404, so the newest is tried first and the one that answers is remembered. */
async function graph(register: "DAR" | "MAT" | "BBR", entity: string, where: string, fields: string, first = 20): Promise<Record<string, unknown>[]> {
  const now = new Date().toISOString()
  const query = `query { ${entity}(first: ${first}, registreringstid: "${now}", virkningstid: "${now}", where: ${where}) { nodes { ${fields} } } }`
  const versions = [...new Set([working.get(register), "v3", "v2"].filter((v): v is string => Boolean(v)))]
  for (const v of versions) {
    const r = await fetch(`https://graphql.datafordeler.dk/${register}/${v}?${new URLSearchParams({ apiKey: process.env.DATAFORDELER_API_KEY ?? "" })}`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ query }), cache: "no-store", signal: AbortSignal.timeout(9000) }).catch(() => null)
    if (!r) throw new Error("Datafordeleren svarer ikke lige nu.")
    if (r.status === 404) continue
    if (r.status === 401 || r.status === 403) throw new Error("Datafordeleren afviser API-nøglen.")
    const d = (await r.json().catch(() => null)) as { data?: Record<string, { nodes?: Record<string, unknown>[] } | null>; errors?: { message?: string }[] } | null
    if (!r.ok || d?.errors?.length || !d?.data) {
      console.error(`[registers] ${register}/${v} ${entity}`, r.status, (d?.errors?.[0]?.message ?? "").slice(0, 200))
      throw new Error("Datafordeleren kunne ikke svare på opslaget.")
    }
    working.set(register, v)
    return d.data[entity]?.nodes ?? []
  }
  throw new Error("Registerets version er lukket. Opslaget skal opdateres.")
}
const text = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v))
const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
const eq = (field: string, value: string) => `{ ${field}: { eq: ${JSON.stringify(value)} } }`

async function buildings(id: string): Promise<Building[]> {
  const rows = await graph("BBR", "BBR_Bygning", eq("husnummer", id), "id_lokalId status byg021BygningensAnvendelse byg026Opfoerelsesaar byg038SamletBygningsareal byg039BygningensSamledeBoligAreal byg040BygningensSamledeErhvervsAreal byg041BebyggetAreal byg054AntalEtager", 100)
  // Status 6 is "opført": planned, demolished and wrongly registered buildings are left out.
  const seen = new Set<string>()
  return rows.filter((b) => { const k = String(b.id_lokalId); if (String(b.status) !== "6" || seen.has(k)) return false; seen.add(k); return true })
    .map((b) => ({ use: text(b.byg021BygningensAnvendelse), year: num(b.byg026Opfoerelsesaar), total: num(b.byg038SamletBygningsareal), home: num(b.byg039BygningensSamledeBoligAreal), business: num(b.byg040BygningensSamledeErhvervsAreal), footprint: num(b.byg041BebyggetAreal), floors: num(b.byg054AntalEtager) }))
}

async function parcel(id: string) {
  const [house] = await graph("DAR", "DAR_Husnummer", eq("id_lokalId", id), "id_lokalId jordstykke", 1)
  const plot = text(house?.jordstykke)
  if (!plot) return null
  const [own] = await graph("MAT", "MAT_Jordstykke", eq("id_lokalId", plot), "id_lokalId matrikelnummer ejerlavLokalId registreretAreal", 1)
  if (!own) return null
  const district = text(own.ejerlavLokalId)
  const [area] = district ? await graph("MAT", "MAT_Ejerlav", eq("id_lokalId", district), "id_lokalId ejerlavsnavn", 1).catch(() => []) : []
  return { number: text(own.matrikelnummer), district: text(area?.ejerlavsnavn), area: num(own.registreretAreal) }
}

export type Profile = { address: OfficialAddress; property: PropertyData; cadastral: { number: string | null; district: string | null }; ground: Ground | null; problems: string[]; at: string }

/** Everything the public registers know about an address. Each source is asked on its own, so one that fails only leaves its own fields empty. */
export async function propertyProfile(address: OfficialAddress, point?: { lat: number; lng: number }): Promise<Profile> {
  const at = new Date().toISOString()
  const spot = point ?? address
  const problems = new Set<string>()
  const guard = async <T,>(p: Promise<T>, empty: T) => { try { return await p } catch (e) { problems.add(e instanceof Error ? e.message : "Et register svarede ikke."); return empty } }
  const on = registersConfigured()
  const [rows, plot, land] = await Promise.all([
    on ? guard(buildings(address.id), null as Building[] | null) : null,
    on ? guard(parcel(address.id), null) : null,
    guard(findGround(spot.lat, spot.lng), { ground: null, problem: null }),
  ])
  if (!on) problems.add("Ejendomsdata er ikke slået til endnu (mangler nøgle til Datafordeleren).")
  const missing = (source: string, note?: string): PropertyField => ({ value: null, status: "missing", source, at, ...(note ? { note } : {}) })
  const found = (value: string | number, source: string, note?: string): PropertyField => ({ value, status: "found", source, at, ...(note ? { note } : {}) })
  const why = on ? undefined : "Kræver nøgle til Datafordeleren"
  const facts = rows?.length ? fromBuildings(rows, at) : {}
  const none = rows && !rows.length ? "Ingen bygning er registreret på netop denne adresse" : why
  const property: PropertyData = {
    municipality: address.municipalityName ? found(address.municipalityName, "DAR") : missing("DAR"),
    cadastral: plot?.number ? found([plot.number, plot.district].filter(Boolean).join(", "), "Matriklen") : missing("Matriklen", why),
    land_area_m2: plot?.area ? found(plot.area, "Matriklen", "Adressens eget jordstykke") : land.ground?.source === "matrikel" ? { value: areaOf(land.ground.boundary), status: "estimated", source: "Matriklen", at, note: "Målt på kortet" } : missing("Matriklen", why),
    building_area_m2: missing("BBR", none), building_type: missing("BBR", none), usage: missing("BBR", none), building_count: missing("BBR", none), floors: missing("BBR", none), building_year: missing("BBR", none),
    ...facts,
    ...(land.ground?.source === "building" ? { footprint_m2: { value: areaOf(land.ground.boundary), status: "estimated", source: "OpenStreetMap", at, note: "Målt på kortet, ikke et officielt tal" } as PropertyField } : {}),
  }
  // The address point should lie on the ground that was found. If not, a person must look at it.
  if (land.ground && distanceToBoundary(land.ground.boundary, address.lat, address.lng) > 60 && property.land_area_m2?.status === "estimated") property.land_area_m2 = { ...property.land_area_m2, status: "check" }
  return { address, property, cadastral: { number: plot?.number ?? null, district: plot?.district ?? null }, ground: land.ground, problems: [...problems], at }
}

