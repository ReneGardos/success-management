"use client"

import { useRouter } from "next/navigation"
import MapView, { type MapDot } from "@/components/map-view"

/** All the organization's locations on one map. Tap a dot to open the location. */
export default function LocationsMap({ dots }: { dots: MapDot[] }) {
  const router = useRouter()
  return <MapView dots={dots} label="Kort over alle steder" onDot={(id) => router.push(`/admin/steder/${id}`)} />
}
