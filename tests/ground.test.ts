import { afterEach, test } from "node:test"
import assert from "node:assert/strict"
import { areaOf, cleanBoundary, distanceToBoundary, fromGeoJson, fromUtm32, judge, toUtm32, type Boundary } from "../lib/parcel.ts"
import { findGround } from "../lib/backend/ground.ts"
import { unanswered } from "../lib/finish.ts"

const near = (a: number, b: number, d: number) => assert.ok(Math.abs(a - b) < d, `${a} ≠ ${b}`)
/** A 100 × 60 m plot in UTM32 with its south-west corner at (x, y). */
const plot = (x: number, y: number, w = 100, h = 60) => [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]]
const X = 534000, Y = 6225000
const at = (dx: number, dy: number) => { const [lng, lat] = fromUtm32(X + dx, Y + dy); return { lat, lng } }
const ground = fromGeoJson({ type: "Polygon", coordinates: plot(X, Y) }) as Boundary
const area = { lat: at(50, 30).lat, lng: at(50, 30).lng, radius_m: 200, boundary: ground }

test("UTM32 matches the official pair and goes both ways", () => {
  const [x, y] = toUtm32(55.6832383751223, 12.5851471984198)
  near(x, 725369.59, 0.1); near(y, 6176652.55, 0.1)
  const [lng, lat] = fromUtm32(x, y)
  near(lng, 12.5851471984198, 1e-7); near(lat, 55.6832383751223, 1e-7)
})
test("only the ground counts, not the circle", () => {
  const j = (dx: number, dy: number, acc: number) => { const p = at(dx, dy); return judge(area, p.lat, p.lng, acc)! }
  assert.deepEqual(j(50, 30, 10), { distance: 0, inside: true })
  assert.equal(j(110, 30, 15).inside, true) // 10 m outside, phone says ±15 m
  assert.equal(j(140, 30, 15).inside, false)
  near(j(140, 30, 15).distance, 40, 1.5)
  assert.equal(j(200, 30, 900).inside, false) // a very rough position does not open the door
  assert.equal(j(27000, 0, 20).inside, false)
})
test("holes, area and bad input", () => {
  const [outer] = ground[0], hole = (fromGeoJson({ type: "Polygon", coordinates: plot(X + 40, Y + 20, 20, 20) }) as Boundary)[0][0]
  const p = at(50, 30)
  assert.ok(distanceToBoundary([[outer, hole]], p.lat, p.lng) > 5)
  near(areaOf(ground), 6000, 60)
  assert.equal(cleanBoundary([[[[200, 10], [1, 2], [3, 4]]]]), null)
  assert.equal(cleanBoundary("x"), null)
})

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch; delete process.env.DATAFORDELER_API_KEY })
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })

test("all parcels of the same property are used, far ones are not", async () => {
  process.env.DATAFORDELER_API_KEY = "k"
  const flade = (id: string, x: number) => ({ properties: { jordstykkeLokalId: id }, geometry: { type: "Polygon", coordinates: plot(x, Y) } })
  const asked: string[] = []
  globalThis.fetch = (async (u: string) => {
    const q = new URL(u).searchParams, layer = q.get("typeNames"), cql = q.get("cql_filter") ?? ""
    asked.push(`${layer} ${cql}`)
    if (layer === "mat_v001:lodflade_current") return json({ features: q.has("bbox") ? [flade("1", X)] : [flade("1", X), flade("2", X + 100), flade("3", X + 5000)] })
    return json({ features: cql.startsWith("id_lokalId") ? [{ properties: { id_lokalId: "1", matrikelnummer: "12a", samletFastEjendomLokalId: "77" } }] : [1, 2, 3].map((i) => ({ properties: { id_lokalId: String(i) } })) })
  }) as typeof fetch
  const p = at(50, 30)
  const { ground: g } = await findGround(p.lat, p.lng)
  assert.equal(g?.source, "matrikel"); assert.equal(g?.label, "Matrikel 12a + 1 på samme ejendom"); assert.equal(g?.boundary.length, 2)
  assert.ok(asked.some((a) => a.includes("samletFastEjendomLokalId = '77'")))
})
test("a refused key falls back to the building and says why", async () => {
  process.env.DATAFORDELER_API_KEY = "secret"
  const p = at(50, 30)
  globalThis.fetch = (async (u: string) => (u.includes("datafordeler") ? json({}, 401) : json({ category: "building", geojson: { type: "Polygon", coordinates: ground[0] } }))) as typeof fetch
  const r = await findGround(p.lat, p.lng)
  assert.equal(r.ground?.source, "building"); assert.match(r.problem ?? "", /API-nøglen/); assert.ok(!JSON.stringify(r).includes("secret"))
  globalThis.fetch = (async () => json({ category: "highway", geojson: { type: "Polygon", coordinates: ground[0] } })) as typeof fetch
  assert.equal((await findGround(p.lat, p.lng)).ground, null)
})
test("checklist: every task needs an answer", () => {
  const row = { reason: "", needsPhoto: false, hasPhoto: false }
  assert.deepEqual(unanswered([{ ...row, id: "a", done: true }, { ...row, id: "b", done: false }, { ...row, id: "c", done: false, reason: "Ikke tid nok" }, { ...row, id: "d", done: true, needsPhoto: true }]), ["b", "d"])
})
