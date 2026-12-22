"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Hand, LogOut } from "lucide-react"
import { claimShift } from "@/app/medarbejder/actions"
import { finishShift } from "@/app/medarbejder/tjek-ud/actions"
import { bestPosition } from "@/lib/position"

const btn = "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg px-5 text-base font-semibold disabled:opacity-60"

export function ClaimButton({ jobId }: { jobId: string }) {
  const router = useRouter()
  const [message, setMessage] = useState("")
  const [pending, start] = useTransition()
  return (
    <div className="flex flex-col gap-2">
      <button type="button" disabled={pending} className={`${btn} border border-primary text-primary`} onClick={() => start(async () => {
        const result = await claimShift(jobId)
        setMessage(result.message)
        if (result.ok) router.refresh()
      })}><Hand className="size-5" aria-hidden="true" /> {pending ? "Tager vagten…" : "Tag vagten"}</button>
      {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    </div>
  )
}

/** Check-out for a registration whose shift no longer exists (deleted by the office): no checklist to go through. */
export function EndLooseEntry({ entryId }: { entryId: string }) {
  const router = useRouter()
  const [message, setMessage] = useState("")
  const [pending, start] = useTransition()
  return (
    <div className="flex flex-col gap-2">
      <button type="button" disabled={pending} className="field-btn field-btn-primary" onClick={() => start(async () => {
        const { pos } = await bestPosition({ maxMs: 8000 })
        try {
          const result = await finishShift({ entryId, items: [], reportNote: "", officeNote: "", breakMin: 0, km: 0, missing: [], skipReason: "", workDone: false }, pos)
          setMessage(result.message)
          if (result.ok) router.refresh()
        } catch { setMessage("Kunne ikke tjekke ud. Prøv igen.") }
      })}><LogOut className="size-5" aria-hidden="true" /> {pending ? "Tjekker ud…" : "Tjek ud"}</button>
      {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    </div>
  )
}
