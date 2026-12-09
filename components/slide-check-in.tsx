"use client"

import { useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ChevronsRight, Loader2 } from "lucide-react"
import { checkIn } from "@/app/medarbejder/actions"
import { clock, enqueue, looksOffline } from "@/lib/offline-queue"

function position(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }), () => resolve(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 })
  })
}

/** "Slide to check in" – hard to trigger by accident in a pocket, quick on purpose. Keyboard: Enter/Space. */
export default function SlideCheckIn({ jobId, label = "Skub for at tjekke ind" }: { jobId: string; label?: string }) {
  const router = useRouter()
  const track = useRef<HTMLDivElement>(null)
  const [x, setX] = useState(0)
  const [drag, setDrag] = useState<number | null>(null)
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState("")
  const [queuedAt, setQueuedAt] = useState("")
  const max = () => (track.current ? track.current.clientWidth - 56 : 200)

  function fire() {
    setX(max())
    start(async () => {
      const at = new Date().toISOString()
      setMsg("Finder din position…")
      const pos = await position()
      const park = async () => {
        await enqueue({ type: "checkin", jobId, pos, at })
        navigator.vibrate?.(40)
        setQueuedAt(at)
        setMsg(`Ingen forbindelse. Dit check-in kl. ${clock(at)} er gemt på telefonen og sendes, så snart der er net.`)
      }
      try {
        if (navigator.onLine === false) return await park()
        const r = await checkIn(jobId, pos)
        setMsg(r.message)
        if (r.ok) { navigator.vibrate?.(40); router.refresh() } else setX(0)
      } catch (e) {
        if (looksOffline(e)) await park().catch(() => { setMsg("Kunne ikke tjekke ind. Prøv igen."); setX(0) })
        else { setMsg("Kunne ikke tjekke ind. Prøv igen."); setX(0) }
      }
    })
  }
  if (queuedAt) return <div className="slide-wrap"><p className="geo is-far"><span><strong>Check-in kl. {clock(queuedAt)} venter på net</strong><small>Det er gemt på telefonen og sendes automatisk. Du kan gå i gang.</small></span></p></div>
  return (
    <div className="slide-wrap">
      <div ref={track} className={`slide${pending ? " is-busy" : ""}`} style={{ ["--x" as string]: `${x}px` }}>
        <span className="slide-label">{pending ? "Tjekker ind…" : label}</span>
        <button
          type="button"
          className="slide-knob"
          aria-label="Tjek ind"
          disabled={pending}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fire() } }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(e.clientX - x) }}
          onPointerMove={(e) => { if (drag !== null) setX(Math.max(0, Math.min(max(), e.clientX - drag))) }}
          onPointerUp={() => { if (drag === null) return; setDrag(null); if (x > max() * 0.85) fire(); else setX(0) }}
          onPointerCancel={() => { setDrag(null); setX(0) }}
        >
          {pending ? <Loader2 className="size-6 animate-spin" /> : <ChevronsRight className="size-6" />}
        </button>
      </div>
      {msg && <p className="slide-msg" role="status">{msg}</p>}
    </div>
  )
}
