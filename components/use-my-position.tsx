"use client"

import { useState, useTransition } from "react"
import { Crosshair } from "lucide-react"
import { setLocationPosition } from "@/app/admin/steder/actions"
import { bestPosition } from "@/lib/position"

/** Button that saves the phone's current position as the location's check-in point. */
export default function UseMyPosition({ id }: { id: string }) {
  const [message, setMessage] = useState("")
  const [pending, startTransition] = useTransition()

  function run() {
    setMessage("Finder position…")
    startTransition(async () => {
      const { pos, problem } = await bestPosition({ good: 15, ok: 30, settleMs: 6000, maxMs: 15000 })
      if (!pos) return setMessage(problem === "denied" ? "Giv adgang til placering i browseren, og prøv igen." : "Positionen blev ikke fundet. Gå udenfor, eller sæt punktet på kortet.")
      // A rough point (typically from a computer) would make every later check-in look wrong.
      if (pos.accuracy > 100) return setMessage(`Positionen er for upræcis (±${Math.round(pos.accuracy)} m) og blev ikke gemt. Sæt punktet på kortet i stedet.`)
      const result = await setLocationPosition(id, pos.lat, pos.lng)
      setMessage(result.ok ? `Position gemt (±${Math.round(pos.accuracy)} m). ${result.ground ? `Område: ${result.ground}.` : "Grunden blev ikke fundet – tegn den på kortet."}` : "Kunne ikke gemme positionen.")
    })
  }

  return (
    <span className="admin-inline-form">
      <button type="button" onClick={run} disabled={pending}><Crosshair className="size-4" aria-hidden="true" /> Brug min position</button>
      {message && <small role="status">{message}</small>}
    </span>
  )
}
