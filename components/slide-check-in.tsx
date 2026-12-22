"use client"

import { useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ChevronsRight, Loader2 } from "lucide-react"
import { askForCheckIn, checkIn } from "@/app/medarbejder/actions"
import { clock, enqueue, looksOffline, type Pos } from "@/lib/offline-queue"
import { bestPosition } from "@/lib/position"

const reasons = {
  far: ["Jeg står ved stedet – GPS rammer forkert", "Jeg henter nøgle eller udstyr først", "Vagten er flyttet til en anden adresse"],
  nogps: ["Jeg står ved stedet, men GPS virker ikke", "Jeg vil ikke dele min placering", "Telefonen har dårlig dækning"],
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
  const [ask, setAsk] = useState<{ kind: "far" | "nogps"; pos: Pos } | null>(null)
  const [blocked, setBlocked] = useState<{ pos: Pos } | null>(null)
  const [asked, setAsked] = useState(false)
  const [other, setOther] = useState("")
  const max = () => (track.current ? track.current.clientWidth - 56 : 200)

  function fire(reason?: string, known?: Pos) {
    setX(max())
    start(async () => {
      const at = new Date().toISOString()
      setMsg("Finder din position…")
      const pos = reason ? known ?? null : (await bestPosition()).pos
      const park = async () => {
        await enqueue({ type: "checkin", jobId, pos, at })
        navigator.vibrate?.(40)
        setQueuedAt(at)
        setMsg(`Ingen forbindelse. Dit check-in kl. ${clock(at)} er gemt på telefonen og sendes, så snart der er net.`)
      }
      try {
        if (navigator.onLine === false) return await park()
        const r = await checkIn(jobId, pos, undefined, reason)
        setMsg(r.message)
        setBlocked(r.blocked ? { pos } : null)
        setAsk(r.needsReason ? { kind: r.needsReason, pos } : null)
        if (r.ok) { navigator.vibrate?.(40); router.refresh() } else setX(0)
      } catch (e) {
        if (looksOffline(e)) await park().catch(() => { setMsg("Kunne ikke tjekke ind. Prøv igen."); setX(0) })
        else { setMsg("Kunne ikke tjekke ind. Prøv igen."); setX(0) }
      }
    })
  }
  if (queuedAt) return <div className="slide-wrap"><p className="geo is-far"><span><strong>Check-in kl. {clock(queuedAt)} venter på net</strong><small>Det er gemt på telefonen og sendes automatisk. Du kan gå i gang.</small></span></p></div>
  if (blocked) return (
    <div className="slide-wrap">
      <div className="why" role="group" aria-label="Kan ikke tjekke ind">
        <strong role="status">{msg}</strong>
        <button type="button" className="why-go" disabled={pending} onClick={() => fire()}>{pending ? "Finder din position…" : "Jeg er fremme – prøv igen"}</button>
        {!asked && (
          <details>
            <summary>Er du på stedet, og virker det ikke?</summary>
            <p>Scan QR-skiltet, hvis der hænger et. Ellers kan kontoret åbne for vagten.</p>
            <div className="why-other">
              <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={200} placeholder="Hvad er galt?" aria-label="Hvad er galt?" />
              <button type="button" disabled={pending || other.trim().length < 3} onClick={() => start(async () => {
                try { const r = await askForCheckIn(jobId, blocked.pos, other); setMsg(r.message); if (r.ok) setAsked(true) } catch { setMsg("Beskeden blev ikke sendt. Ring til kontoret.") }
              })}>Spørg kontoret</button>
            </div>
          </details>
        )}
      </div>
    </div>
  )
  if (ask) return (
    <div className="slide-wrap">
      <div className="why" role="group" aria-label="Årsag">
        <strong>{pending ? "Tjekker ind…" : msg}</strong>
        {reasons[ask.kind].map((r) => <button key={r} type="button" disabled={pending} onClick={() => fire(r, ask.pos)}>{r}</button>)}
        <div className="why-other">
          <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={200} placeholder="Anden årsag" aria-label="Anden årsag" />
          <button type="button" disabled={pending || other.trim().length < 3} onClick={() => fire(other.trim(), ask.pos)}>Tjek ind</button>
        </div>
        <button type="button" className="why-again" disabled={pending} onClick={() => { setAsk(null); setMsg(""); setX(0) }}>Prøv at finde min position igen</button>
      </div>
    </div>
  )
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
