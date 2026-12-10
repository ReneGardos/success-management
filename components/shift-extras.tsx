"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { DoorOpen, Eye, Loader2, Send, ShieldAlert } from "lucide-react"
import { onMyWay, revealCodes } from "@/app/medarbejder/actions"

/** Codes are fetched only when tapped (and the view is logged). */
export function RevealCodes({ jobId, hasDoor, hasAlarm }: { jobId: string; hasDoor: boolean; hasAlarm: boolean }) {
  const [pending, start] = useTransition()
  const [codes, setCodes] = useState<{ door?: string | null; alarm?: string | null } | null>(null)
  const [err, setErr] = useState("")
  if (!hasDoor && !hasAlarm) return null
  if (!codes) return (
    <div>
      <button type="button" className="field-btn" disabled={pending} onClick={() => start(async () => {
        setErr("")
        try { const r = await revealCodes(jobId); if (r.ok) setCodes({ door: r.door, alarm: r.alarm }); else setErr(r.message ?? "Kunne ikke hente koden.") } catch { setErr("Ingen forbindelse – prøv igen.") }
      })}>{pending ? <Loader2 className="size-5 animate-spin" /> : <Eye className="size-5" />} Vis {hasDoor && hasAlarm ? "dørkode og alarm" : hasDoor ? "dørkode" : "alarmkode"}</button>
      {err && <p className="field-err" role="alert">{err}</p>}
    </div>
  )
  return (
    <>
      {codes.door && <div><dt><DoorOpen className="size-4" /> Dørkode</dt><dd className="sd-code">{codes.door}</dd></div>}
      {codes.alarm && <div><dt><ShieldAlert className="size-4" /> Alarm</dt><dd className="sd-code">{codes.alarm}</dd></div>}
    </>
  )
}

export function OnMyWay({ jobId, sentAt }: { jobId: string; sentAt: string | null }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState("")
  if (sentAt) return <p className="pt-muted" style={{ margin: 0 }}><Send className="size-4 inline" /> Kunden fik besked om, at du er på vej, kl. {new Date(sentAt).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" })}.</p>
  return (
    <div>
      <button type="button" className="field-btn" disabled={pending} onClick={() => start(async () => { try { const r = await onMyWay(jobId); setMsg(r.message); if (r.ok) router.refresh() } catch { setMsg("Ingen forbindelse – prøv igen.") } })}>
        {pending ? <Loader2 className="size-5 animate-spin" /> : <Send className="size-5" />} Jeg er på vej – giv kunden besked
      </button>
      {msg && <p className="slide-msg">{msg}</p>}
    </div>
  )
}
