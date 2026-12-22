"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { CloudOff, Loader2, RefreshCw } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { clock, dequeue, looksOffline, queued, QUEUE_EVENT, type Stored } from "@/lib/offline-queue"
import { checkIn, checkOut } from "@/app/medarbejder/actions"
import { finishShift } from "@/app/medarbejder/tjek-ud/actions"
import { registerShiftPhoto, shiftUploadTarget } from "@/app/medarbejder/rapport/actions"

const label = (i: Stored) => (i.type === "checkin" ? `Check-in kl. ${clock(i.at)}` : i.type === "checkout" || i.type === "finish" ? `Check-ud kl. ${clock(i.at)}` : "Billede")

/** Sends one queued item. Returns "sent", "rejected: reason" or throws when there is still no connection. */
async function send(i: Stored): Promise<string> {
  if (i.type === "checkin") {
    const r = await checkIn(i.jobId, i.pos, i.at)
    return r.ok || /allerede/i.test(r.message) ? "sent" : `rejected: ${r.message}`
  }
  if (i.type === "checkout") {
    const r = await checkOut(i.entryId, i.pos, i.note, i.done, { km: i.km, breakMin: i.breakMin, at: i.at })
    return r.ok ? "sent" : `rejected: ${r.message}`
  }
  if (i.type === "finish") {
    const r = await finishShift(i.payload, i.pos, i.at)
    return r.ok ? "sent" : `rejected: ${r.message}`
  }
  const target = await shiftUploadTarget(i.jobId)
  const { error } = await createClient().storage.from("org-photos").uploadToSignedUrl(target.path, target.token, i.blob, { contentType: "image/jpeg" })
  if (error) { if (looksOffline(new Error(error.message))) throw new TypeError(error.message); return `rejected: ${error.message}` }
  const r = await registerShiftPhoto(i.jobId, target.path, i.kind, i.caption)
  return r.ok ? "sent" : `rejected: ${r.message ?? "ikke gemt"}`
}

/** Floating pill in the employee app: shows what waits for a connection and sends it automatically. */
export default function OfflineSync() {
  const router = useRouter()
  const [items, setItems] = useState<Stored[]>([])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState("")
  const running = useRef(false)

  const flush = useCallback(async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    let sent = 0
    try {
      for (const i of await queued()) {
        try {
          const r = await send(i)
          await dequeue(i.id)
          if (r === "sent") sent++
          else setNote(`${label(i)} blev ikke godtaget: ${r.replace("rejected: ", "")}`)
        } catch (e) {
          if (looksOffline(e)) break
          // The server answered with an error we cannot fix by waiting: drop it and say so.
          await dequeue(i.id)
          setNote(`${label(i)} kunne ikke sendes. Sig det til kontoret.`)
        }
      }
    } finally {
      running.current = false
      setBusy(false)
      setItems(await queued())
      if (sent) { setNote(`${sent} ting sendt – alt er gemt.`); router.refresh(); setTimeout(() => setNote(""), 6000) }
    }
  }, [router])

  useEffect(() => {
    const refresh = () => { queued().then(setItems) }
    refresh()
    flush()
    const onOnline = () => { flush() }
    window.addEventListener(QUEUE_EVENT, refresh)
    window.addEventListener("online", onOnline)
    const timer = setInterval(() => { queued().then((q) => { if (q.length && navigator.onLine !== false) flush() }) }, 30000)
    return () => { window.removeEventListener(QUEUE_EVENT, refresh); window.removeEventListener("online", onOnline); clearInterval(timer) }
  }, [flush])

  if (!items.length && !note) return null
  return (
    <div className="oq" role="status">
      {items.length > 0 && (
        <>
          {busy ? <Loader2 className="size-5 animate-spin" /> : <CloudOff className="size-5" />}
          <span><strong>{items.length} venter på net</strong><small>{items.slice(0, 3).map(label).join(" · ")}{items.length > 3 ? " …" : ""}. Sendes automatisk – luk ikke appen helt.</small></span>
          <button type="button" onClick={() => flush()} disabled={busy} aria-label="Prøv at sende nu"><RefreshCw className="size-4" /></button>
        </>
      )}
      {!items.length && note && <span><strong>{note}</strong></span>}
      {items.length > 0 && note && <small className="oq-note">{note}</small>}
    </div>
  )
}
