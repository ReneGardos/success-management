"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { CheckCircle2, Loader2, LogIn } from "lucide-react"
import { qrCheckIn } from "@/app/medarbejder/actions"
import { bestPosition } from "@/lib/position"

export default function QrCheckInButton({ token, jobId, reportHref }: { token: string; jobId: string; reportHref: string }) {
  const [pending, start] = useTransition()
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null)
  if (res?.ok) return (
    <div className="field-form">
      <p className="field-ok" role="status"><CheckCircle2 className="size-5 inline" /> {res.message}</p>
      <Link href={reportHref} className="field-btn field-btn-primary">Åbn tjeklisten</Link>
    </div>
  )
  return (
    <div className="field-form">
      <button type="button" className="field-btn field-btn-primary" disabled={pending} onClick={() => start(async () => {
        // The sign proves presence; the position is a bonus and never holds up the check-in for long.
        const { pos } = await bestPosition({ settleMs: 2500, maxMs: 5000 })
        try { setRes((await qrCheckIn(token, jobId, pos)) as { ok: boolean; message: string }) } catch { setRes({ ok: false, message: "Kunne ikke tjekke ind. Prøv igen." }) }
      })}>
        {pending ? <Loader2 className="size-5 animate-spin" /> : <LogIn className="size-5" />} Tjek ind nu
      </button>
      {res && !res.ok && <p className="field-err" role="alert">{res.message}</p>}
    </div>
  )
}
