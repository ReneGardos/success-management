"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ArrowRightLeft, Hand, Loader2, Undo2 } from "lucide-react"
import { declineOffer, offerShift, takeOverShift, withdrawOffer } from "@/app/medarbejder/actions"

type R = { ok: boolean; message: string }

export function OfferShift({ jobId, openId, colleagues = [], askedName }: { jobId: string; openId?: string | null; colleagues?: { id: string; name: string }[]; askedName?: string | null }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [target, setTarget] = useState("")
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<R | null>(null)
  const run = (f: () => Promise<R>) => start(async () => { const r = await f(); setMsg(r); if (r.ok) { setOpen(false); router.refresh() } })
  if (openId) return (
    <div className="ho">
      <p className="ho-note"><ArrowRightLeft className="size-4" /> {askedName ? `${askedName} er spurgt – du er på vagten, indtil der er svaret ja.` : "Sat til overtagelse – du er på vagten, indtil en kollega tager den."}</p>
      <button type="button" className="field-btn" disabled={pending} onClick={() => run(() => withdrawOffer(openId))}>{pending ? <Loader2 className="size-5 animate-spin" /> : <Undo2 className="size-5" />} Behold vagten</button>
      {msg && <p className="slide-msg">{msg.message}</p>}
    </div>
  )
  return (
    <div className="ho">
      {open ? (
        <>
          {colleagues.length > 0 && (
            <label className="ho-pick">Hvem skal spørges?
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Alle kollegaer</option>
                {colleagues.map((c) => <option key={c.id} value={c.id}>Kun {c.name}</option>)}
              </select>
            </label>
          )}
          <input className="field-note" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Hvorfor? (valgfrit – fx lægetid)" maxLength={300} />
          <div className="pt-actions">
            <button type="button" className="field-btn field-btn-primary" disabled={pending} onClick={() => run(() => offerShift(jobId, reason, target || undefined))}>{pending ? <Loader2 className="size-5 animate-spin" /> : <ArrowRightLeft className="size-5" />} {target ? "Spørg kollegaen" : "Sæt til overtagelse"}</button>
            <button type="button" className="field-btn" onClick={() => setOpen(false)}>Fortryd</button>
          </div>
        </>
      ) : <button type="button" className="field-btn" onClick={() => setOpen(true)}><ArrowRightLeft className="size-5" /> Kan ikke? Afgiv eller byt vagt</button>}
      {msg && <p className="slide-msg">{msg.message}</p>}
    </div>
  )
}

export function TakeOver({ handoverId }: { handoverId: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState("")
  return (
    <div className="ho">
      <button type="button" className="field-btn field-btn-primary" disabled={pending} onClick={() => start(async () => { const r = await takeOverShift(handoverId); setMsg(r.message); if (r.ok) { navigator.vibrate?.(30); router.refresh() } })}>{pending ? <Loader2 className="size-5 animate-spin" /> : <Hand className="size-5" />} Overtag vagten</button>
      {msg && <p className="slide-msg">{msg}</p>}
    </div>
  )
}

export function DeclineOffer({ handoverId }: { handoverId: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState("")
  return (
    <div className="ho">
      <button type="button" className="field-btn" disabled={pending} onClick={() => start(async () => { const r = await declineOffer(handoverId); setMsg(r.message); if (r.ok) router.refresh() })}>{pending ? <Loader2 className="size-5 animate-spin" /> : <Undo2 className="size-5" />} Kan desværre ikke</button>
      {msg && <p className="slide-msg">{msg}</p>}
    </div>
  )
}
