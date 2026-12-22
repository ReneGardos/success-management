import { allowedDistance, distanceMeters } from "@/lib/geo"

/** GeoJSON MultiPolygon coordinates: polygons → rings (first is the outline, the rest are holes) → [lng, lat]. */
export type Boundary = [number, number][][][]
export type Area = { lat: number | null; lng: number | null; radius_m: number; boundary?: Boundary | null }

/** A phone standing just inside the line can report a point just outside it: its own inaccuracy counts, but never more than this. */
export const EDGE_TOLERANCE_M = 30

const M_PER_DEG = 111320

function inRing(ring: [number, number][], x: number, y: number) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export const insideBoundary = (b: Boundary, lat: number, lng: number) => b.some(([outer, ...holes]) => inRing(outer, lng, lat) && !holes.some((h) => inRing(h, lng, lat)))

/** Metres from the point to the ground: 0 when standing on it. */
export function distanceToBoundary(b: Boundary, lat: number, lng: number) {
  if (insideBoundary(b, lat, lng)) return 0
  const kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180), ky = M_PER_DEG
  let best = Infinity
  for (const poly of b) for (const ring of poly) for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length]
    const ax = (p[0] - lng) * kx, ay = (p[1] - lat) * ky, dx = (q[0] - p[0]) * kx, dy = (q[1] - p[1]) * ky
    const len = dx * dx + dy * dy
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return Math.max(1, Math.round(best))
}

/** Is this position at the location? The ground decides when it is known, otherwise the circle around the point. Null: the location has no position. */
export function judge(area: Area | null | undefined, lat: number, lng: number, accuracy: number | null | undefined): { distance: number; inside: boolean } | null {
  if (!area) return null
  if (area.boundary?.length) {
    const distance = distanceToBoundary(area.boundary, lat, lng)
    return { distance, inside: distance <= Math.min(EDGE_TOLERANCE_M, Math.max(0, accuracy ?? 0)) }
  }
  if (area.lat === null || area.lng === null) return null
  const distance = distanceMeters(lat, lng, area.lat, area.lng)
  return { distance, inside: distance <= allowedDistance(area.radius_m, accuracy) }
}

/** Accepts only a sane boundary in Denmark, rounded to about 10 cm. Used on everything from outside: browser, public registers. */
export function cleanBoundary(raw: unknown): Boundary | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > 60) return null
  let points = 0
  const out: Boundary = []
  for (const poly of raw) {
    if (!Array.isArray(poly) || !poly.length) return null
    const rings: [number, number][][] = []
    for (const ring of poly) {
      if (!Array.isArray(ring) || ring.length < 3) return null
      const pts: [number, number][] = []
      for (const p of ring) {
        const lng = Number((p as unknown[])?.[0]), lat = Number((p as unknown[])?.[1])
        if (!(lng > 7 && lng < 16 && lat > 54 && lat < 58.5) || ++points > 5000) return null
        pts.push([Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6])
      }
      rings.push(pts)
    }
    out.push(rings)
  }
  return out
}

// ETRS89 / UTM zone 32N (EPSG:25832), the coordinate system of the Danish cadastre. Series expansion, accurate to centimetres.
const A = 6378137, F = 1 / 298.257222101, K0 = 0.9996, E2 = F * (2 - F), EP2 = E2 / (1 - E2)
const arc = (p: number) => A * ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * p - ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * p) + ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * E2 ** 3) / 3072) * Math.sin(6 * p))

export function toUtm32(lat: number, lng: number): [number, number] {
  const p = (lat * Math.PI) / 180, l = ((lng - 9) * Math.PI) / 180
  const n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2), t = Math.tan(p) ** 2, c = EP2 * Math.cos(p) ** 2, a = l * Math.cos(p)
  const x = K0 * n * (a + ((1 - t + c) * a ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * EP2) * a ** 5) / 120) + 500000
  const y = K0 * (arc(p) + n * Math.tan(p) * (a ** 2 / 2 + ((5 - t + 9 * c + 4 * c * c) * a ** 4) / 24 + ((61 - 58 * t + t * t + 600 * c - 330 * EP2) * a ** 6) / 720))
  return [x, y]
}

export function fromUtm32(x: number, y: number): [number, number] {
  const mu = y / K0 / (A * (1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256))
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2))
  const p = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu)
  const c = EP2 * Math.cos(p) ** 2, t = Math.tan(p) ** 2, s = 1 - E2 * Math.sin(p) ** 2, n = A / Math.sqrt(s), r = (A * (1 - E2)) / s ** 1.5, d = (x - 500000) / (n * K0)
  const lat = p - ((n * Math.tan(p)) / r) * (d ** 2 / 2 - ((5 + 3 * t + 10 * c - 4 * c * c - 9 * EP2) * d ** 4) / 24 + ((61 + 90 * t + 298 * c + 45 * t * t - 252 * EP2 - 3 * c * c) * d ** 6) / 720)
  const lng = (d - ((1 + 2 * t + c) * d ** 3) / 6 + ((5 - 2 * c + 28 * t - 3 * c * c + 8 * EP2 + 24 * t * t) * d ** 5) / 120) / Math.cos(p)
  return [9 + (lng * 180) / Math.PI, (lat * 180) / Math.PI]
}

type Geometry = { type?: string; coordinates?: unknown } | null | undefined

/** GeoJSON Polygon/MultiPolygon → boundary, whether the register answers in UTM32 metres or in degrees. */
export function fromGeoJson(g: Geometry): Boundary | null {
  const polys = g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : null
  if (!Array.isArray(polys)) return null
  try {
    return cleanBoundary((polys as number[][][][]).map((poly) => poly.map((ring) => ring.map(([x, y]) => (Math.abs(x) > 180 ? fromUtm32(x, y) : [x, y])))))
  } catch { return null }
}

/** Area in m², for showing the admin what was found. */
export function areaOf(b: Boundary) {
  const ringArea = (r: [number, number][]) => {
    const k = Math.cos((r[0][1] * Math.PI) / 180) * M_PER_DEG * M_PER_DEG
    return Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + (p[0] - r[0][0]) * (q[1] - r[0][1]) - (q[0] - r[0][0]) * (p[1] - r[0][1]) }, 0) / 2) * k
  }
  return Math.round(b.reduce((t, [o, ...h]) => t + ringArea(o) - h.reduce((x, r) => x + ringArea(r), 0), 0))
}
