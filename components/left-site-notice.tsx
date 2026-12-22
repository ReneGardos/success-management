"use client"

import { useEffect, useState } from "react"
import { Navigation } from "lucide-react"
import { metres } from "@/lib/geo"
import { judge, type Boundary } from "@/lib/parcel"

/**
 * Reminder while the app is open: you are checked in, but the phone has left the location.
 * Runs only when access is already granted, and nothing is stored or sent. (A web app cannot do this in the background.)
 */
export default function LeftSiteNotice({ lat, lng, radius, boundary }: { lat: number; lng: number; radius: number; boundary?: Boundary | null }) {
  const [away, setAway] = useState<number | null>(null)
  useEffect(() => {
    let watch: number | null = null
    let cancelled = false
    let misses = 0
    navigator.permissions?.query({ name: "geolocation" as PermissionName }).then((r) => {
      if (cancelled || r.state !== "granted") return
      watch = navigator.geolocation.watchPosition((p) => {
        const j = judge({ lat, lng, radius_m: radius, boundary }, p.coords.latitude, p.coords.longitude, p.coords.accuracy)!
        // Two readings in a row and a good margin, so a single jump in the GPS does not trigger it.
        misses = !j.inside && j.distance > 100 + Math.min(150, p.coords.accuracy) ? misses + 1 : 0
        setAway(misses >= 2 ? j.distance : null)
      }, () => {}, { enableHighAccuracy: false, maximumAge: 30000 })
    }).catch(() => {})
    return () => { cancelled = true; if (watch !== null) navigator.geolocation.clearWatch(watch) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lng, radius])
  if (away === null) return null
  return <p className="geo is-far" role="status"><Navigation className="size-5" /><span><strong>Du er {metres(away)} fra stedet</strong><small>Er du færdig? Husk at tjekke ud.</small></span></p>
}
