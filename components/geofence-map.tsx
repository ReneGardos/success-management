"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { Loader2, MapPin, Minus, Plus, Search } from "lucide-react"
import { findCompany, lookupGround, saveArea } from "@/app/admin/steder/actions"
import type { AddressHit } from "@/lib/geo"
import { areaOf, type Boundary } from "@/lib/parcel"

const T = 256
const DK = { lat: 56.17, lng: 9.55, zoom: 7 }
const clampLat = (v: number) => Math.max(-85, Math.min(85, v))
const toX = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z * T
const toY = (lat: number, z: number) => { const r = (clampLat(lat) * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z * T }
const toLng = (x: number, z: number) => (x / (2 ** z * T)) * 360 - 180
const toLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / (2 ** z * T)))) * 180) / Math.PI
const pxPerMetre = (lat: number, z: number) => (2 ** z * T) / (40075016.686 * Math.cos((lat * Math.PI) / 180))
const circleZoom = (lat: number, radius: number) => Math.max(15, Math.min(18, Math.floor(Math.log2(130 / (radius * pxPerMetre(lat, 0))))))

type View = { lat: number; lng: number; zoom: number }
/** Centre and closest zoom where the whole ground is visible on a phone. */
function fitGround(b: Boundary): View {
  const pts = b.flat(2)
  const lngs = pts.map((p) => p[0]), lats = pts.map((p) => p[1])
  const w = Math.min(...lngs), e = Math.max(...lngs), s = Math.min(...lats), n = Math.max(...lats)
  let zoom = 19
  while (zoom > 13 && (toX(e, zoom) - toX(w, zoom) > 280 || toY(s, zoom) - toY(n, zoom) > 240)) zoom--
  return { lat: (s + n) / 2, lng: (w + e) / 2, zoom }
}
const size2 = (b: Boundary) => `${areaOf(b).toLocaleString("da-DK")} m²`

/**
 * Where check-in is allowed. Find the company → its ground is fetched and drawn → save.
 * If the ground is wrong it can be fetched again at another point, extended with a neighbouring parcel, or drawn by hand.
 */
export default function GeofenceMap({ id, lat, lng, radius, boundary, source, label, search }: { id: string; lat: number | null; lng: number | null; radius: number; boundary: Boundary | null; source: string | null; label: string | null; search: string }) {
  const box = useRef<HTMLDivElement>(null)
  const known = lat !== null && lng !== null
  const [point, setPoint] = useState(known ? { lat: lat!, lng: lng! } : null)
  const [ground, setGround] = useState<{ b: Boundary; source: string; label: string } | null>(boundary?.length ? { b: boundary, source: source ?? "drawn", label: label ?? "Valgt område" } : null)
  const [view, setView] = useState<View>(boundary?.length ? fitGround(boundary) : known ? { lat: lat!, lng: lng!, zoom: circleZoom(lat!, radius) } : DK)
  const [drawing, setDrawing] = useState<[number, number][] | null>(null)
  const [size, setSize] = useState({ w: 0, h: 320 })
  const [drag, setDrag] = useState<{ px: number; py: number; x: number; y: number } | null>(null)
  const [q, setQ] = useState(search)
  const [hits, setHits] = useState<AddressHit[] | null>(null)
  const [msg, setMsg] = useState("")
  const [dirty, setDirty] = useState(false)
  const [searching, startSearch] = useTransition()
  const [busy, startWork] = useTransition()

  // Saved elsewhere on the page ("Brug min position"): follow it, unless the admin is in the middle of something here.
  const saved = `${lat},${lng},${label},${boundary ? areaOf(boundary) : 0}`
  const seen = useRef(saved)
  useEffect(() => {
    if (seen.current === saved) return
    seen.current = saved
    if (dirty || drawing) return
    setPoint(lat !== null && lng !== null ? { lat, lng } : null)
    setGround(boundary?.length ? { b: boundary, source: source ?? "drawn", label: label ?? "Valgt område" } : null)
    if (boundary?.length) setView(fitGround(boundary)); else if (lat !== null && lng !== null) setView({ lat, lng, zoom: circleZoom(lat, radius) })
  }, [saved, dirty, drawing, lat, lng, boundary, source, label, radius])

  // The map sits inside a closed <details>: tiles are only fetched once it has a width.
  useEffect(() => {
    if (!box.current) return
    const o = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) || 320 }))
    o.observe(box.current)
    return () => o.disconnect()
  }, [])

  const z = view.zoom
  const cx = toX(view.lng, z), cy = toY(view.lat, z)
  const left = cx - size.w / 2, top = cy - size.h / 2
  const px = ([ln, la]: [number, number]) => `${(toX(ln, z) - left).toFixed(1)},${(toY(la, z) - top).toFixed(1)}`
  const tiles: { key: string; x: number; y: number; src: string }[] = []
  if (size.w) for (let tx = Math.floor(left / T); tx * T < left + size.w; tx++) for (let ty = Math.floor(top / T); ty * T < top + size.h; ty++) {
    const n = 2 ** z
    if (ty < 0 || ty >= n) continue
    tiles.push({ key: `${z}/${tx}/${ty}`, x: tx * T - left, y: ty * T - top, src: `https://tile.openstreetmap.org/${z}/${((tx % n) + n) % n}/${ty}.png` })
  }
  const zoom = (d: number) => setView((v) => ({ ...v, zoom: Math.max(6, Math.min(19, v.zoom + d)) }))
  const move = (dx: number, dy: number) => setView((v) => ({ ...v, lng: toLng(toX(v.lng, v.zoom) + dx, v.zoom), lat: toLat(toY(v.lat, v.zoom) + dy, v.zoom) }))

  /** Fetches the ground at a point. `add` keeps what is already chosen (the company also uses the plot next door). */
  function fetchGround(at: { lat: number; lng: number }, add = false) {
    startWork(async () => {
      setMsg("Finder grunden…")
      const r = await lookupGround(at.lat, at.lng).catch(() => ({ ground: null, problem: "Opslaget fejlede. Prøv igen." }))
      if (!r.ground) { if (!add) { setPoint(at); setDirty(true) } return setMsg(`${r.problem ?? "Grunden blev ikke fundet."} Du kan tegne den selv.`) }
      const b = add && ground ? [...ground.b, ...r.ground.boundary] : r.ground.boundary
      setGround({ b, source: r.ground.source, label: add && ground ? `${ground.label} + ${r.ground.label}`.slice(0, 120) : r.ground.label })
      if (!add) setPoint(at)
      setView(fitGround(b)); setDirty(true)
      setMsg(r.ground.source === "matrikel" ? "Grunden er hentet fra matriklen. Se om den passer, og gem." : `${r.problem ?? ""} Bygningens omrids er brugt i stedet. Tegn selv, hvis grunden er større.`)
    })
  }
  function finishDrawing() {
    if (!drawing || drawing.length < 3) return
    const b: Boundary = [[[...drawing, drawing[0]]]]
    setGround({ b, source: "drawn", label: "Tegnet på kortet" })
    if (!point) setPoint({ lat: fitGround(b).lat, lng: fitGround(b).lng })
    setDrawing(null); setView(fitGround(b)); setDirty(true); setMsg("Området er tegnet. Husk at gemme.")
  }
  const save = () => startWork(async () => {
    const p = point ?? { lat: view.lat, lng: view.lng }
    const res = await saveArea(id, { ...p, radius, boundary: ground?.b ?? null, source: ground?.source ?? null, label: ground?.label ?? null }).catch(() => ({ ok: false }))
    if (res.ok) setDirty(false)
    setMsg(res.ok ? "Gemt. Medarbejderne kan nu kun tjekke ind her." : "Kunne ikke gemme. Prøv igen.")
  })

  return (
    <div className="gf">
      <div className="gf-search">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault() }} placeholder="Virksomhedens navn eller adresse" aria-label="Find virksomheden" />
        <button type="button" disabled={searching} onClick={() => startSearch(async () => { setMsg(""); setHits(await findCompany(id, q).catch(() => [])) })}>{searching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />} Find</button>
      </div>
      {hits && (hits.length
        ? <ul className="gf-hits">{hits.map((h) => <li key={`${h.lat},${h.lng}`}><button type="button" onClick={() => { setHits(null); setDrawing(null); setView({ lat: h.lat, lng: h.lng, zoom: 18 }); fetchGround({ lat: h.lat, lng: h.lng }) }}>{h.label}</button></li>)}</ul>
        : <p className="gf-msg">Ingen fundet. Skriv adressen med postnummer og by, eller find stedet på kortet.</p>)}
      <div
        ref={box} className="gf-map" tabIndex={0} role="application" aria-label="Kort over det område, hvor der kan tjekkes ind. Træk kortet, eller brug piletasterne."
        onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button, a")) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ px: e.clientX, py: e.clientY, x: cx, y: cy }) }}
        onPointerMove={(e) => { if (drag) setView((v) => ({ ...v, lng: toLng(drag.x - (e.clientX - drag.px), v.zoom), lat: toLat(drag.y - (e.clientY - drag.py), v.zoom) })) }}
        onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}
        onKeyDown={(e) => { const s = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key]; if (s) { e.preventDefault(); move(s[0], s[1]) } }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {tiles.map((t) => <img key={t.key} src={t.src} alt="" width={T} height={T} draggable={false} style={{ transform: `translate(${t.x}px, ${t.y}px)` }} />)}
        <svg className="gf-svg" width={size.w} height={size.h} aria-hidden="true">
          {!drawing && ground && <path fillRule="evenodd" d={ground.b.map((poly) => poly.map((r) => `M${r.map(px).join("L")}Z`).join("")).join("")} />}
          {!drawing && !ground && point && <circle cx={toX(point.lng, z) - left} cy={toY(point.lat, z) - top} r={radius * pxPerMetre(point.lat, z)} />}
          {drawing && drawing.length > 0 && <polyline points={[...drawing.map(px), `${size.w / 2},${size.h / 2}`].join(" ")} />}
          {drawing?.map((p, i) => <circle key={i} className="gf-corner" cx={toX(p[0], z) - left} cy={toY(p[1], z) - top} r={6} />)}
        </svg>
        {drawing ? <span className="gf-cross" /> : point && <MapPin className="gf-pin" style={{ left: toX(point.lng, z) - left, top: toY(point.lat, z) - top }} />}
        {!drawing && <span className="gf-cross is-soft" />}
        <div className="gf-zoom"><button type="button" onClick={() => zoom(1)} aria-label="Zoom ind"><Plus className="size-4" /></button><button type="button" onClick={() => zoom(-1)} aria-label="Zoom ud"><Minus className="size-4" /></button></div>
        <a className="gf-osm" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
      </div>
      {drawing ? (
        <>
          <p className="gf-msg">Træk kortet, så krydset står på et hjørne af grunden, og tryk “Sæt hjørne”. Gå hele vejen rundt.</p>
          <div className="gf-tools">
            <button type="button" className="is-main" onClick={() => setDrawing([...drawing, [view.lng, view.lat]])}>Sæt hjørne ({drawing.length})</button>
            <button type="button" disabled={drawing.length < 3} onClick={finishDrawing}>Færdig</button>
            <button type="button" disabled={!drawing.length} onClick={() => setDrawing(drawing.slice(0, -1))}>Fortryd</button>
            <button type="button" onClick={() => setDrawing(null)}>Annullér</button>
          </div>
        </>
      ) : (
        <>
          <p className="gf-now"><strong>{ground ? ground.label : point ? `Cirkel på ${radius} m` : "Intet område valgt"}</strong>{ground ? ` · ${size2(ground.b)}` : point ? " · vælg grunden for at gøre det præcist" : ""}</p>
          <div className="gf-tools">
            <button type="button" disabled={busy || z < 15} onClick={() => fetchGround({ lat: view.lat, lng: view.lng })}>Brug grunden ved krydset</button>
            {ground && <button type="button" disabled={busy || z < 15} onClick={() => fetchGround({ lat: view.lat, lng: view.lng }, true)}>Læg grunden ved krydset til</button>}
            <button type="button" disabled={busy || z < 15} onClick={() => { setDrawing([]); setMsg("") }}>Tegn selv</button>
          </div>
          {z < 15 && <p className="gf-msg">Find virksomheden, eller zoom ind på den.</p>}
          <button type="button" className="admin-primary gf-save" disabled={busy || !dirty || (!point && !ground)} onClick={save}>{busy ? "Vent…" : dirty ? "Gem området" : "Området er gemt"}</button>
        </>
      )}
      {msg && <p className="gf-msg" role="status">{msg}</p>}
    </div>
  )
}
