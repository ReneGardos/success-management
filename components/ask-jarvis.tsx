"use client"

import { useState } from "react"
import { Send } from "lucide-react"

/** Question field on the front page. The answer comes in the Jarvis panel. */
export default function AskJarvis() {
  const [q, setQ] = useState("")
  return (
    <form className="ov-ask" onSubmit={(e) => { e.preventDefault(); window.dispatchEvent(new CustomEvent("jarvis:ask", { detail: q.trim() })); setQ("") }}>
      <label htmlFor="ov-ask">Spørg Jarvis</label>
      <div><input id="ov-ask" value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} placeholder="Hvem er ledig i morgen kl. 8?" autoComplete="off" /><button type="submit" aria-label="Spørg"><Send aria-hidden="true" /></button></div>
    </form>
  )
}
