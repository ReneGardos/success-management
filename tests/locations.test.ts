import { afterEach, test } from "node:test"
import assert from "node:assert/strict"
import { addCommand, cleanQuery, municipalityCodeFor, municipalityName, rankHits, sameAddress, splitAddress, type OfficialHit } from "../lib/address.ts"
import { fromBuildings, mergeProperty, propertyColumns, showValue, suggestChecklist, useLabel, type Building } from "../lib/property.ts"
import { exactAddress, officialAddress, propertyProfile, searchOfficial } from "../lib/backend/registers.ts"
import { findDuplicates, nearest, type Place } from "../lib/backend/locations.ts"

const IKAST = "0a3f5092-0368-32b8-e044-0003ba298018"
const hit = (label: string, number = label.match(/\d+[A-Z]?/)![0], id = IKAST): OfficialHit => ({ id, label, street: label.replace(/ \d.*/, ""), number, postalCode: label.match(/(\d{4}) [^,]+$/)![1], city: label.match(/\d{4} ([^,]+)$/)![1] })

test("spoken commands become an address", () => {
  assert.equal(addCommand("JARVIS, tilføj en ny rengøringslokation på Bredgade 20 i Herning."), "Bredgade 20 i Herning")
  assert.equal(addCommand("Tilføj Danmarksgade 31, 7430 Ikast."), "Danmarksgade 31, 7430 Ikast")
  assert.equal(addCommand("kan du oprette et nyt sted på adressen Ny Banegårdsgade 4, 8000 Aarhus C"), "Ny Banegårdsgade 4, 8000 Aarhus C")
  assert.equal(addCommand("tilføj Ny Banegårdsgade 4"), "Ny Banegårdsgade 4")
  assert.equal(addCommand("Tilføj den her adresse til kunden"), null)
  assert.equal(addCommand("Opret en vagt i morgen"), null)
  assert.equal(addCommand("Hvor mange steder har vi?"), null)
  assert.equal(cleanQuery("  Tingvejen 14N, 8600 Silkeborg "), "Tingvejen 14N, 8600 Silkeborg")
})
test("addresses are split, also without postcode and with a floor", () => {
  assert.deepEqual(splitAddress("Bredgade 20 i Herning"), { street: "Bredgade", number: "20", postalCode: null, town: "Herning" })
  assert.deepEqual(splitAddress("Tingvejen 14 n, 8600 Silkeborg"), { street: "Tingvejen", number: "14N", postalCode: "8600", town: "Silkeborg" })
  assert.deepEqual(splitAddress("Vestergade 58, 2. tv, 8000 Aarhus C"), { street: "Vestergade", number: "58", postalCode: "8000", town: "Aarhus C" })
  assert.equal(splitAddress("Bredgade").number, null)
})
test("the town picks the right one of many, and nothing is guessed", () => {
  const all = [hit("Bredgade 20, 1260 København K"), hit("Bredgade 20, Hoven, 6880 Tarm"), hit("Bredgade 20, 7400 Herning"), hit("Bredgade 200, 7400 Herning")]
  assert.equal(rankHits(all, "Bredgade 20 i Herning").exact?.label, "Bredgade 20, 7400 Herning")
  assert.equal(rankHits(all, "bredgade 20 hoven").exact?.label, "Bredgade 20, Hoven, 6880 Tarm")
  assert.equal(rankHits(all, "Bredgade 20").exact, null)
  const missed = rankHits(all, "Bredgade 20 i Skagen")
  assert.ok(missed.townMissed); assert.equal(missed.exact, null); assert.equal(missed.hits.length, 4)
})
test("same address, however it is written", () => {
  assert.ok(sameAddress("danmarksgade 31, 7430 ikast", "Danmarksgade 31, 7430 Ikast"))
  assert.ok(sameAddress("Danmarksgade 31 Ikast", "Danmarksgade 31, 7430 Ikast"))
  assert.ok(!sameAddress("Danmarksgade 31", "Danmarksgade 31, 7430 Ikast")) // no town: could be anywhere
  assert.ok(!sameAddress("Danmarksgade 31, 9000 Aalborg", "Danmarksgade 31, 7430 Ikast"))
  assert.equal(municipalityName("0756"), "Ikast-Brande"); assert.equal(municipalityCodeFor("Herning"), "0657"); assert.equal(municipalityCodeFor("Ikast"), "0756")
})

const b = (x: Partial<Building>): Building => ({ use: "321", year: 1990, total: 500, home: 0, business: 500, footprint: 250, floors: 2, ...x })
test("buildings: sheds do not decide, unknown is said to be missing", () => {
  const p = fromBuildings([b({}), b({ use: "323", total: 900, business: 900, floors: 1, year: 1000 }), b({ use: "930", total: 20, business: 0 })], "t")
  assert.equal(p.building_area_m2?.value, 1400); assert.equal(p.building_type?.value, "Lager"); assert.equal(p.building_count?.value, 3)
  assert.equal(p.building_year?.status, "missing"); assert.equal(p.usage?.value, "Erhverv"); assert.equal(p.floors?.value, 2)
  assert.deepEqual(fromBuildings([], "t"), {})
  assert.equal(useLabel("777"), "Anvendelseskode 777")
  assert.equal(suggestChecklist("Kontor"), "kontor"); assert.equal(suggestChecklist("Etagebolig"), "trappe"); assert.equal(suggestChecklist("Kirke"), null)
})
test("a person's correction is never overwritten, estimates never become official", () => {
  const f = (value: number, status: "confirmed" | "found" | "estimated") => ({ value, status, source: "x", at: "t" })
  const m = mergeProperty({ floors: f(3, "confirmed"), building_area_m2: f(10, "found") }, { floors: f(1, "found"), building_area_m2: f(20, "found") })
  assert.equal(m.floors?.value, 3); assert.equal(m.building_area_m2?.value, 20)
  assert.equal(propertyColumns({ land_area_m2: f(800, "estimated") }).land_area_m2, null)
  assert.equal(showValue("land_area_m2", f(1800, "estimated")), "ca. 1.800 m²")
})

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch; delete process.env.DATAFORDELER_API_KEY })
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
// Real answers from adressevaelger.dk, 23 December 2026 (shortened).
const real = { status: "ok", husnummer: { id_lokalid: IKAST, husnummertekst: "31", adgangsadressebetegnelse: "Danmarksgade 31, 7430 Ikast", vejnavn: "Danmarksgade", adgangspunkt: { koordinater: { x: 509924.98, y: 6221254.13 } }, postnummer: { navn: "Ikast", postnr: "7430" }, navngivenvejkommunedel: { kommune: "0756" } } }
const search = { status: "ok", beskrivelse: "", fund: [{ type: "husnummer", id: "0a3f5089-15c9-32b8-e044-0003ba298018", titel: "Danmarksgade 31, 5000 Odense C", vejnavn: "Danmarksgade", husnummer: "31" }, { type: "husnummer", id: IKAST, titel: "Danmarksgade 31, 7430 Ikast", vejnavn: "Danmarksgade", husnummer: "31" }] }

test("text → official address with position and municipality", async () => {
  globalThis.fetch = (async (u: string) => json(u.includes("/soeg") ? search : real)) as typeof fetch
  const a = await exactAddress("Tilføj Danmarksgade 31 i Ikast")
  assert.equal(a?.label, "Danmarksgade 31, 7430 Ikast"); assert.equal(a?.municipalityName, "Ikast-Brande")
  assert.ok(Math.abs(a!.lat - 56.136) < 0.002 && Math.abs(a!.lng - 9.1597) < 0.002, `${a!.lat},${a!.lng}`)
  assert.equal(await exactAddress("Danmarksgade 31"), null)
})
test("the address service is down or unknown id: says so, does not throw", async () => {
  globalThis.fetch = (async () => { throw new Error("offline") }) as typeof fetch
  assert.match((await searchOfficial("Danmarksgade 31, 7430 Ikast")).problem ?? "", /uden opslag/)
  globalThis.fetch = (async () => json({}, 403)) as typeof fetch
  assert.match((await searchOfficial("Danmarksgade 31, 7430 Ikast")).problem ?? "", /ADRESSEVAELGER_TOKEN/)
  assert.equal(await officialAddress(IKAST), null)
  globalThis.fetch = (async () => json({}, 404)) as typeof fetch
  assert.equal(await officialAddress(IKAST), null); assert.equal(await officialAddress("../x"), null)
})

const addr = { id: IKAST, label: "Danmarksgade 31, 7430 Ikast", street: "Danmarksgade", number: "31", postalCode: "7430", city: "Ikast", municipalityCode: "0756", municipalityName: "Ikast-Brande", lat: 56.1363, lng: 9.1597 }
const registers = (over: (u: URL, q: string) => Response | null = () => null) => (async (u: string, init?: RequestInit) => {
  const url = new URL(u), q = init?.body ? String(JSON.parse(String(init.body)).query) : ""
  const special = over(url, q)
  if (special) return special
  if (url.host === "graphql.datafordeler.dk") {
    const nodes = (entity: string, rows: unknown[]) => json({ data: { [entity]: { nodes: rows } } })
    if (q.includes("BBR_Bygning")) return nodes("BBR_Bygning", [{ id_lokalId: "1", status: "6", byg021BygningensAnvendelse: "321", byg026Opfoerelsesaar: 1998, byg038SamletBygningsareal: 640, byg040BygningensSamledeErhvervsAreal: 640, byg054AntalEtager: 2 }, { id_lokalId: "2", status: "10", byg038SamletBygningsareal: 9999 }])
    if (q.includes("DAR_Husnummer")) return nodes("DAR_Husnummer", [{ jordstykke: "422270" }])
    if (q.includes("MAT_Jordstykke")) return nodes("MAT_Jordstykke", [{ matrikelnummer: "12a", ejerlavLokalId: "9", registreretAreal: 1500 }])
    if (q.includes("MAT_Ejerlav")) return nodes("MAT_Ejerlav", [{ ejerlavsnavn: "Ikast By, Ikast" }])
  }
  return json({}, 503)
}) as typeof fetch

test("property profile from the registers, demolished buildings left out", async () => {
  process.env.DATAFORDELER_API_KEY = "k"
  globalThis.fetch = registers()
  const { property: p, cadastral } = await propertyProfile(addr)
  assert.equal(p.building_area_m2?.value, 640); assert.equal(p.building_type?.value, "Kontor"); assert.equal(p.building_area_m2?.source, "BBR")
  assert.equal(p.cadastral?.value, "12a, Ikast By, Ikast"); assert.equal(p.land_area_m2?.value, 1500); assert.equal(cadastral.number, "12a")
  assert.ok(Object.values(p).every((f) => f!.at && f!.source))
})
test("an old register version is skipped, one failing register leaves the others", async () => {
  process.env.DATAFORDELER_API_KEY = "secret"
  const asked: string[] = []
  globalThis.fetch = registers((u, q) => { asked.push(u.pathname); return u.pathname === "/MAT/v3" ? json({}, 404) : q.includes("BBR_") ? json({ errors: [{ message: "x" }] }) : null })
  const r = await propertyProfile(addr)
  assert.ok(asked.includes("/MAT/v2")); assert.equal(r.property.land_area_m2?.value, 1500)
  assert.equal(r.property.building_area_m2?.status, "missing"); assert.ok(r.problems.length); assert.ok(!JSON.stringify(r).includes("secret"))
})
test("without a key the address still works and nothing is made up", async () => {
  globalThis.fetch = registers()
  const { property: p, problems } = await propertyProfile(addr)
  assert.equal(p.municipality?.value, "Ikast-Brande"); assert.equal(p.building_area_m2?.value, null); assert.equal(p.building_area_m2?.status, "missing")
  assert.match(problems.join(), /nøgle/)
})
test("duplicates and neighbours", () => {
  const pl = (id: string, x: Partial<Place>): Place => ({ id, name: id, address: "Andenvej 1, 8600 Silkeborg", lat: null, lng: null, address_id: null, active: true, customer_id: null, ...x })
  const places = [pl("id", { address_id: IKAST }), pl("tekst", { address: "danmarksgade 31, 7430 ikast" }), pl("punkt", { address: "denmarksgade 31", lat: 56.13632, lng: 9.15972 }), pl("nabo", { lat: 56.1372, lng: 9.1597 }), pl("langt", { lat: 57, lng: 10 })]
  assert.deepEqual(findDuplicates(places, addr).map((p) => p.id), ["id", "tekst", "punkt"])
  assert.deepEqual(nearest(places, addr, 5000).map((p) => p.id), ["punkt", "nabo"])
})
