/** Map maths and the tile provider in one place: change `tileUrl` and `MAP_CREDIT` to use another map supplier. */
import type { Boundary } from "@/lib/parcel"

export const TILE = 256
export const tileUrl = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
export const MAP_CREDIT = { label: "© OpenStreetMap", href: "https://www.openstreetmap.org/copyright" }
export const DENMARK = { lat: 56.17, lng: 9.55, zoom: 7 }

const clampLat = (v: number) => Math.max(-85, Math.min(85, v))
export const toX = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z * TILE
export const toY = (lat: number, z: number) => { const r = (clampLat(lat) * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z * TILE }
export const toLng = (x: number, z: number) => (x / (2 ** z * TILE)) * 360 - 180
export const toLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / (2 ** z * TILE)))) * 180) / Math.PI
export const pxPerMetre = (lat: number, z: number) => (2 ** z * TILE) / (40075016.686 * Math.cos((lat * Math.PI) / 180))

export type View = { lat: number; lng: number; zoom: number }
/** Centre and closest zoom where all points are visible on a phone. */
export function fitPoints(pts: [number, number][], maxZoom = 19, minZoom = 6): View {
  if (!pts.length) return DENMARK
  const lngs = pts.map((p) => p[0]), lats = pts.map((p) => p[1])
  const w = Math.min(...lngs), e = Math.max(...lngs), s = Math.min(...lats), n = Math.max(...lats)
  let zoom = maxZoom
  while (zoom > minZoom && (toX(e, zoom) - toX(w, zoom) > 280 || toY(s, zoom) - toY(n, zoom) > 240)) zoom--
  return { lat: (s + n) / 2, lng: (w + e) / 2, zoom }
}
export const fitGround = (b: Boundary) => fitPoints(b.flat(2), 19, 13)

/** The tiles that cover a box of `w` × `h` pixels whose top left corner is at (left, top). */
export function tilesFor(z: number, left: number, top: number, w: number, h: number) {
  const out: { key: string; x: number; y: number; src: string }[] = []
  if (!w) return out
  const n = 2 ** z
  for (let tx = Math.floor(left / TILE); tx * TILE < left + w; tx++) for (let ty = Math.floor(top / TILE); ty * TILE < top + h; ty++) {
    if (ty >= 0 && ty < n) out.push({ key: `${z}/${tx}/${ty}`, x: tx * TILE - left, y: ty * TILE - top, src: tileUrl(z, ((tx % n) + n) % n, ty) })
  }
  return out
}
