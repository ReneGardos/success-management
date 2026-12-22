"use client"

import { useEffect, useRef, useState } from "react"
import { LocateFixed, MapPinOff, Navigation } from "lucide-react"
import { metres } from "@/lib/geo"
import { judge, type Boundary } from "@/lib/parcel"

type State = "idle" | "asking" | "ok" | "denied" | "unavailable"

/**
 * Live "how far am I from the location" line above the check-in slider.
 * Starts by itself when location access is already granted; otherwise the employee taps to allow it.
 */
export default function GeoStatus({ lat, lng, radius, address, required, boundary = null }: { lat: number | null; lng: number | null; radius: number; address?: string; required?: boolean; boundary?: Boundary | null }) {
  const [state, setState] = useState<State>("idle")
  const [fix, setFix] = useState<{ d: number | null; near: boolean; acc: number } | null>(null)
  const watch = useRef<number | null>(null)

  function start() {
    if (!("geolocation" in navigator)) return setState("unavailable")
    if (watch.current !== null) return
    setState((s) => (s === "ok" ? s : "asking"))
    watch.current = navigator.geolocation.watchPosition(
      (p) => {
        const j = judge({ lat, lng, radius_m: radius, boundary }, p.coords.latitude, p.coords.longitude, p.coords.accuracy)
        setFix({ d: j?.distance ?? null, near: Boolean(j?.inside), acc: Math.round(p.coords.accuracy) })
        setState("ok")
      },
      (e) => {
        if (watch.current !== null) navigator.geolocation.clearWatch(watch.current)
        watch.current = null
        setState(e.code === e.PERMISSION_DENIED ? "denied" : "unavailable")
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 },
    )
  }

  useEffect(() => {
    let cancelled = false
    navigator.permissions?.query({ name: "geolocation" as PermissionName }).then((r) => {
      if (cancelled) return
      if (r.state === "granted") start()
      else if (r.state === "denied") setState("denied")
    }).catch(() => {})
    return () => {
      cancelled = true
      if (watch.current !== null) navigator.geolocation.clearWatch(watch.current)
      watch.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (state === "idle") return <button type="button" className="geo geo-ask" onClick={start}><LocateFixed className="size-5" /> <span><strong>Slå placering til</strong><small>Din position gemmes kun, når du tjekker ind og ud – du bliver ikke fulgt undervejs.</small></span></button>
  if (state === "asking") return <p className="geo"><LocateFixed className="size-5 animate-pulse" /> <span><strong>Finder din position…</strong><small>Sig ja, hvis telefonen spørger om adgang til placering.</small></span></p>
  if (state === "denied") return (
    <div className="geo is-far">
      <MapPinOff className="size-5" />
      <span>
        <strong>Placering er blokeret</strong>
        <small>iPhone: Indstillinger → Anonymitet → Lokalitetstjenester → Safari → “Ved brug”. Android: tryk på hængelåsen i adresselinjen → Tilladelser → Placering → Tillad. Genindlæs så siden.</small>
        <small>{required ? "Her kræves placering. Slå den til, eller scan QR-skiltet på stedet." : "Du kan stadig tjekke ind uden GPS eller med QR-skiltet på stedet – så får kontoret besked."}</small>
      </span>
    </div>
  )
  if (state === "unavailable") return <p className="geo is-far"><MapPinOff className="size-5" /> <span><strong>Kunne ikke finde din position</strong><small>Gå udenfor eller hen til et vindue, og prøv igen. <button type="button" className="geo-retry" onClick={start}>Prøv igen</button></small></span></p>
  if (!fix || fix.d === null) return <p className="geo is-near"><LocateFixed className="size-5" /> <span><strong>Din position er fundet</strong><small>Nøjagtighed ±{fix?.acc ?? "?"} m. Positionen gemmes, når du tjekker ind.</small></span></p>
  const near = fix.near
  return (
    <p className={`geo ${near ? "is-near" : "is-far"}`}>
      {near ? <LocateFixed className="size-5" /> : <Navigation className="size-5" />}
      <span>
        <strong>{near ? fix.d === 0 ? "Du er på stedet" : `Du er ved stedet (${metres(fix.d)})` : `Du er ${metres(fix.d)} fra ${boundary ? "grunden" : "stedet"}`}</strong>
        <small>{near ? `Klar til check-in · nøjagtighed ±${fix.acc} m` : `Tjek ind, når du er fremme${address ? ` på ${address}` : ""}. ${required ? "Her kan du først tjekke ind, når du er fremme." : "Tjekker du ind herfra, spørger vi om årsagen."}`}</small>
      </span>
    </p>
  )
}
