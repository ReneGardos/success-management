"use client"

import { useEffect, useState } from "react"
import { Navigation } from "lucide-react"
import { allowedDistance, distanceMeters, metres } from "@/lib/geo"

/**
 * Reminder while the app is open: you are checked in, but the phone has left the location.
 * Runs only when access is already granted, and nothing is stored or sent. (A web app cannot do this in the background.)
 */
export default function LeftSiteNotice({ lat, lng, radius }: { lat: number; lng: number; radius: number }) {
  const [away, setAway] = useState<number | null>(null)
  useEffect(() => {
    let watch: number | null = null
    let cancelled = false
    let misses = 0
    navigator.permissions?.query({ name: "geolocation" as PermissionName }).then((r) => {
      if (cancelled || r.state !== "granted") return
      watch = navigator.geolocation.watchPosition((p) => {
        const d = distanceMeters(p.coords.latitude, p.coords.longitude, lat, lng)
        // Two readings in a row and 100 m extra, so a single jump in the GPS does not trigger it.
        misses = d > allowedDistance(radius, p.coords.accuracy) + 100 ? misses + 1 : 0
        setAway(misses >= 2 ? d : null)
      }, () => {}, { enableHighAccuracy: false, maximumAge: 30000 })
    }).catch(() => {})
    return () => { cancelled = true; if (watch !== null) navigator.geolocation.clearWatch(watch) }
  }, [lat, lng, radius])
  if (away === null) return null
  return <p className="geo is-far" role="status"><Navigation className="size-5" /><span><strong>Du er {metres(away)} fra stedet</strong><small>Er du færdig? Husk at tjekke ud.</small></span></p>
}
