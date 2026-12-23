"use client"

import { useEffect, useRef, useState } from "react"
import { MapPin, Minus, Plus } from "lucide-react"
import { DENMARK, fitGround, fitPoints, MAP_CREDIT, TILE, tilesFor, toLat, toLng, toX, toY, type View } from "@/lib/map"
import type { Boundary } from "@/lib/parcel"

export type MapDot = { id: string; name: string; lat: number; lng: number }
type Point = { lat: number; lng: number }
type Drag = { kind: "map" | "pin"; px: number; py: number; x: number; y: number }

/** A map with one main marker (movable when `onMove` is given), the ground around it and other locations as dots. */
export default function MapView({ point = null, boundary = null, dots = [], onMove, onDot, label }: { point?: Point | null; boundary?: Boundary | null; dots?: MapDot[]; onMove?: (p: Point) => void; onDot?: (id: string) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const start = (): View => (boundary?.length ? fitGround(boundary) : point ? { ...point, zoom: 17 } : dots.length ? fitPoints(dots.map((d) => [d.lng, d.lat]), 15) : DENMARK)
  const [view, setView] = useState<View>(start)
  const [size, setSize] = useState({ w: 0, h: 320 })
  const [drag, setDrag] = useState<Drag | null>(null)

  useEffect(() => {
    if (!box.current) return
    const o = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) || 320 }))
    o.observe(box.current)
    return () => o.disconnect()
  }, [])

  const z = view.zoom
  const cx = toX(view.lng, z), cy = toY(view.lat, z)
  const left = cx - size.w / 2, top = cy - size.h / 2
  const zoom = (d: number) => setView((v) => ({ ...v, zoom: Math.max(6, Math.min(19, v.zoom + d)) }))
  const pan = (dx: number, dy: number) => setView((v) => ({ ...v, lng: toLng(toX(v.lng, v.zoom) + dx, v.zoom), lat: toLat(toY(v.lat, v.zoom) + dy, v.zoom) }))
  const nudge = (dx: number, dy: number) => { if (point && onMove) onMove({ lng: toLng(toX(point.lng, z) + dx, z), lat: toLat(toY(point.lat, z) + dy, z) }) }
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

  return (
    <div
      ref={box} className="gf-map" tabIndex={0} role="application" aria-label={`${label}. Træk kortet, eller brug piletasterne.`}
      onPointerDown={(e) => {
        const t = e.target as HTMLElement
        const pin = Boolean(t.closest("[data-pin]")) && Boolean(onMove)
        if (!pin && t.closest("button, a")) return
        e.currentTarget.setPointerCapture(e.pointerId)
        setDrag(pin && point ? { kind: "pin", px: e.clientX, py: e.clientY, x: toX(point.lng, z), y: toY(point.lat, z) } : { kind: "map", px: e.clientX, py: e.clientY, x: cx, y: cy })
      }}
      onPointerMove={(e) => {
        if (!drag) return
        const dx = e.clientX - drag.px, dy = e.clientY - drag.py
        if (drag.kind === "pin") onMove?.({ lng: toLng(drag.x + dx, z), lat: toLat(drag.y + dy, z) })
        else setView((v) => ({ ...v, lng: toLng(drag.x - dx, v.zoom), lat: toLat(drag.y - dy, v.zoom) }))
      }}
      onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => { const s = arrows[e.key]; if (!s) return; e.preventDefault(); if ((e.target as HTMLElement).closest("[data-pin]")) nudge(s[0] * 4, s[1] * 4); else pan(s[0] * 20, s[1] * 20) }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {tilesFor(z, left, top, size.w, size.h).map((t) => <img key={t.key} src={t.src} alt="" width={TILE} height={TILE} draggable={false} style={{ transform: `translate(${t.x}px, ${t.y}px)` }} />)}
      <svg className="gf-svg" width={size.w} height={size.h} aria-hidden="true">
        {boundary && <path fillRule="evenodd" d={boundary.map((poly) => poly.map((r) => `M${r.map(([ln, la]) => `${(toX(ln, z) - left).toFixed(1)},${(toY(la, z) - top).toFixed(1)}`).join("L")}Z`).join("")).join("")} />}
      </svg>
      {dots.map((d) => { const s = { left: toX(d.lng, z) - left, top: toY(d.lat, z) - top }; return onDot ? <button key={d.id} type="button" className="mv-dot" style={s} title={d.name} aria-label={d.name} onClick={() => onDot(d.id)} /> : <span key={d.id} className="mv-dot" style={s} title={d.name} /> })}
      {point && (onMove
        ? <button type="button" data-pin className={`mv-pin${drag?.kind === "pin" ? " is-held" : ""}`} style={{ left: toX(point.lng, z) - left, top: toY(point.lat, z) - top }} aria-label="Markør. Træk den, eller flyt den med piletasterne."><MapPin aria-hidden="true" /></button>
        : <MapPin className="gf-pin" aria-hidden="true" style={{ left: toX(point.lng, z) - left, top: toY(point.lat, z) - top }} />)}
      <div className="gf-zoom"><button type="button" onClick={() => zoom(1)} aria-label="Zoom ind"><Plus className="size-4" /></button><button type="button" onClick={() => zoom(-1)} aria-label="Zoom ud"><Minus className="size-4" /></button></div>
      <a className="gf-osm" href={MAP_CREDIT.href} target="_blank" rel="noreferrer">{MAP_CREDIT.label}</a>
    </div>
  )
}
