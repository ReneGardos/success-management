"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { Loader2, MapPin, Minus, Plus, Search } from "lucide-react"
import { findAddress, setLocationPosition } from "@/app/admin/steder/actions"
import type { AddressHit } from "@/lib/geo"

const T = 256
const DK = { lat: 56.17, lng: 9.55, zoom: 7 }
const clampLat = (v: number) => Math.max(-85, Math.min(85, v))
const toX = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z * T
const toY = (lat: number, z: number) => { const r = (clampLat(lat) * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z * T }
const toLng = (x: number, z: number) => (x / (2 ** z * T)) * 360 - 180
const toLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / (2 ** z * T)))) * 180) / Math.PI
const pxPerMetre = (lat: number, z: number) => (2 ** z * T) / (40075016.686 * Math.cos((lat * Math.PI) / 180))
/** Closest zoom where the whole circle fits in the map. */
const fitZoom = (lat: number, radius: number) => Math.max(15, Math.min(18, Math.floor(Math.log2(130 / (radius * pxPerMetre(lat, 0))))))

/** Set the check-in point by moving the map under the pin. The circle is the radius where check-in counts as "at the location". */
export default function GeofenceMap({ id, lat, lng, radius, address }: { id: string; lat: number | null; lng: number | null; radius: number; address: string }) {
  const box = useRef<HTMLDivElement>(null)
  const known = lat !== null && lng !== null
  const [view, setView] = useState(known ? { lat: lat!, lng: lng!, zoom: fitZoom(lat!, radius) } : DK)
  const [r, setR] = useState(radius)
  const [size, setSize] = useState({ w: 0, h: 300 })
  const [drag, setDrag] = useState<{ px: number; py: number; x: number; y: number } | null>(null)
  const [q, setQ] = useState(address)
  const [hits, setHits] = useState<AddressHit[] | null>(null)
  const [msg, setMsg] = useState("")
  const [searching, startSearch] = useTransition()
  const [saving, startSave] = useTransition()

  // "Brug min position" saves a new point next to the map: follow it.
  useEffect(() => { if (lat !== null && lng !== null) setView((v) => ({ lat, lng, zoom: Math.max(15, v.zoom) })) }, [lat, lng])

  // The map sits inside a closed <details>: tiles are only fetched once it has a width.
  useEffect(() => {
    if (!box.current) return
    const o = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) || 300 }))
    o.observe(box.current)
    return () => o.disconnect()
  }, [])

  const z = view.zoom
  const cx = toX(view.lng, z), cy = toY(view.lat, z)
  const left = cx - size.w / 2, top = cy - size.h / 2
  const tiles: { key: string; x: number; y: number; src: string }[] = []
  if (size.w) for (let tx = Math.floor(left / T); tx * T < left + size.w; tx++) for (let ty = Math.floor(top / T); ty * T < top + size.h; ty++) {
    const n = 2 ** z
    if (ty < 0 || ty >= n) continue
    const wx = ((tx % n) + n) % n
    tiles.push({ key: `${z}/${tx}/${ty}`, x: tx * T - left, y: ty * T - top, src: `https://tile.openstreetmap.org/${z}/${wx}/${ty}.png` })
  }
  const ring = r * pxPerMetre(view.lat, z)
  const zoom = (d: number) => setView((v) => ({ ...v, zoom: Math.max(6, Math.min(19, v.zoom + d)) }))
  const move = (dx: number, dy: number) => setView((v) => ({ ...v, lng: toLng(toX(v.lng, v.zoom) + dx, v.zoom), lat: toLat(toY(v.lat, v.zoom) + dy, v.zoom) }))

  return (
    <div className="gf">
      <div className="gf-search">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault() }} placeholder="Vejnavn 1, 8600 Silkeborg" aria-label="Søg adresse på kortet" />
        <button type="button" disabled={searching} onClick={() => startSearch(async () => { setMsg(""); setHits(await findAddress(q).catch(() => [])) })}>{searching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />} Find</button>
      </div>
      {hits && (hits.length
        ? <ul className="gf-hits">{hits.map((h) => <li key={`${h.lat},${h.lng}`}><button type="button" onClick={() => { setView({ lat: h.lat, lng: h.lng, zoom: fitZoom(h.lat, r) }); setHits(null); setMsg("Ret punktet til, så det ligger ved døren, og gem.") }}>{h.label}</button></li>)}</ul>
        : <p className="gf-msg">Adressen blev ikke fundet. Tjek stavningen, og skriv postnummer med.</p>)}
      <div
        ref={box} className="gf-map" tabIndex={0} role="application" aria-label="Kort. Træk kortet, eller brug piletasterne, så nålen står ved indgangen."
        onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button, a")) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ px: e.clientX, py: e.clientY, x: cx, y: cy }) }}
        onPointerMove={(e) => { if (drag) setView((v) => ({ ...v, lng: toLng(drag.x - (e.clientX - drag.px), v.zoom), lat: toLat(drag.y - (e.clientY - drag.py), v.zoom) })) }}
        onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}
        onKeyDown={(e) => { const s = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key]; if (s) { e.preventDefault(); move(s[0], s[1]) } }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {tiles.map((t) => <img key={t.key} src={t.src} alt="" width={T} height={T} draggable={false} style={{ transform: `translate(${t.x}px, ${t.y}px)` }} />)}
        <span className="gf-ring" style={{ width: ring * 2, height: ring * 2 }} />
        <MapPin className="gf-pin" />
        <div className="gf-zoom"><button type="button" onClick={() => zoom(1)} aria-label="Zoom ind"><Plus className="size-4" /></button><button type="button" onClick={() => zoom(-1)} aria-label="Zoom ud"><Minus className="size-4" /></button></div>
        <a className="gf-osm" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
      </div>
      <div className="gf-foot">
        <label>Radius <strong>{r} m</strong><input type="range" min={50} max={500} step={10} value={Math.min(500, r)} onChange={(e) => setR(Number(e.target.value))} /></label>
        <button type="button" className="admin-primary" disabled={saving || z < 15} onClick={() => startSave(async () => {
          const res = await setLocationPosition(id, view.lat, view.lng, "map", r).catch(() => ({ ok: false }))
          setMsg(res.ok ? "Punkt og radius er gemt." : "Kunne ikke gemme. Prøv igen.")
        })}>{saving ? "Gemmer…" : "Gem punkt og radius"}</button>
      </div>
      {z < 15 && <p className="gf-msg">{known ? "Zoom ind for at gemme punktet." : "Stedet har ingen position endnu. Find adressen, eller zoom ind på den."}</p>}
      {msg && <p className="gf-msg" role="status">{msg}</p>}
    </div>
  )
}
