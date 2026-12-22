"use client"

import { useEffect, useState } from "react"
import { BellRing } from "lucide-react"
import "./push-prompt.css"
import { turnOnPush } from "@/lib/push-client"

const KEY = "sm-push-later"
const WEEK = 7 * 86400000

/** Card on the front page until this device gets notifications. "Ikke nu" hides it for a week. */
export default function PushPrompt({ pushKey, why }: { pushKey: string; why: string }) {
  const [state, setState] = useState<"hidden" | "ask" | "ios" | "busy" | "on" | "denied" | "failed">("hidden")
  useEffect(() => {
    if (!pushKey) return
    try { if (Date.now() - Number(localStorage.getItem(KEY) ?? 0) < WEEK) return } catch {}
    const standalone = window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as unknown as { standalone?: boolean }).standalone)
    if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone) return setState("ios")
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return
    if (Notification.permission === "denied") return setState("denied")
    let gone = false
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => { if (!s && !gone) setState("ask") }).catch(() => {})
    return () => { gone = true }
  }, [pushKey])
  if (state === "hidden") return null
  const later = () => { try { localStorage.setItem(KEY, String(Date.now())) } catch {} setState("hidden") }
  const enable = async () => { setState("busy"); try { const r = await turnOnPush(pushKey); setState(r === "off" ? "failed" : r) } catch { setState("failed") } }
  return (
    <section className="push-card" role="status">
      <BellRing aria-hidden="true" />
      <div>
        <strong>{state === "on" ? "Notifikationer er slået til" : "Slå notifikationer til"}</strong>
        <p>{state === "on" ? "Du får nu besked på denne enhed."
          : state === "ios" ? `${why} På iPhone: Åbn siden i Safari, tryk på Del og vælg “Føj til hjemmeskærm”. Åbn så appen derfra, og slå notifikationer til.`
          : state === "denied" ? "De er blokeret på denne enhed. Tillad notifikationer for appen i telefonens eller browserens indstillinger."
          : state === "failed" ? "Det lykkedes ikke. Prøv igen, eller genindlæs siden." : why}</p>
      </div>
      <div className="push-acts">
        {(state === "ask" || state === "busy" || state === "failed") && <button type="button" className="push-yes" onClick={enable} disabled={state === "busy"}>{state === "busy" ? "Vent…" : "Slå til"}</button>}
        {state === "on" ? <button type="button" onClick={() => setState("hidden")}>Luk</button> : <button type="button" onClick={later}>Ikke nu</button>}
      </div>
    </section>
  )
}
