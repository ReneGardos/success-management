"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Check, Loader2, Mic, RotateCcw, Send, Sparkles, Volume2, VolumeX, X } from "lucide-react"
import { Markdown } from "@/lib/md"
import "./jarvis.css"

type Area = "admin" | "employee" | "customer"
type Card = { id: string; summary: string; details: string[]; state: "open" | "busy" | "done" | "failed" | "cancelled"; result?: string }
type Item = { role: "user" | "assistant"; text: string; cards?: Card[]; error?: boolean }

const starters: Record<Area, string[]> = {
  admin: ["Giv mig dagens briefing", "Hvordan går det på stederne den sidste måned?", "Hvem er ledig i morgen kl. 8–12?", "Hvilke fakturaer er ikke betalt?", "Lav en tjekliste til et kontor"],
  employee: ["Hvornår skal jeg på arbejde næste gang?", "Hvad skal jeg vide om min næste vagt?", "Hvor mange timer har jeg denne måned?", "Er der ledige vagter?"],
  customer: ["Hvornår kommer I næste gang?", "Hvordan gik det sidste besøg?", "Har vi ubetalte fakturaer?", "Hvad kan vi bestille ekstra?"],
}

type Recognition = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null }
const speechApi = () => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}
const plain = (t: string) => t.replace(/\*\*?|^#+\s*|^\s*[-*]\s+/gm, "").slice(0, 900)

/** Floating assistant. Answers questions from the person's own data and proposes actions that must be approved. */
export default function Jarvis({ area, storeKey }: { area: Area; storeKey: string }) {
  const path = usePathname() ?? ""
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Item[]>([])
  const [text, setText] = useState("")
  const [steps, setSteps] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [speak, setSpeak] = useState(false)
  const [hint, setHint] = useState("")
  const [canTalk, setCanTalk] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const rec = useRef<Recognition | null>(null)
  const key = `jarvis:${area}:${storeKey}`

  // The conversation follows the person between pages, but only in this tab.
  useEffect(() => {
    setCanTalk(Boolean(speechApi()))
    try { const v = JSON.parse(sessionStorage.getItem(key) ?? "[]"); if (Array.isArray(v)) setItems(v) } catch {}
    try { setSpeak(localStorage.getItem("jarvis:speak") === "1") } catch {}
  }, [key])
  useEffect(() => { if (!busy) try { sessionStorage.setItem(key, JSON.stringify(items.slice(-30))) } catch {} }, [items, busy, key])
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [items, steps, open])
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    window.addEventListener("keydown", esc)
    if (window.matchMedia("(min-width: 761px)").matches) input.current?.focus()
    return () => window.removeEventListener("keydown", esc)
  }, [open])
  useEffect(() => () => { rec.current?.stop(); window.speechSynthesis?.cancel() }, [])

  const say = useCallback((t: string) => {
    if (!("speechSynthesis" in window)) return
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(plain(t))
    u.lang = "da-DK"
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-").startsWith("da"))
    if (voice) u.voice = voice
    window.speechSynthesis.speak(u)
  }, [])

  async function ask(question: string) {
    const q = question.trim()
    if (!q || busy) return
    rec.current?.stop()
    window.speechSynthesis?.cancel()
    setText(""); setHint(""); setSteps([]); setBusy(true)
    const before: Item[] = [...items, { role: "user", text: q }]
    setItems(before)
    // Earlier approvals are part of the story, so Jarvis knows what was done and what was not.
    const messages = before.filter((i) => !i.error).map((i) => ({ role: i.role, content: [i.text, ...(i.cards ?? []).map((c) => `[Forslag: ${c.summary} – ${c.state === "done" ? "godkendt og udført" : c.state === "cancelled" ? "annulleret" : c.state === "failed" ? `mislykkedes: ${c.result ?? ""}` : "ikke besvaret"}]`)].filter(Boolean).join("\n") }))
    const cards: Card[] = []
    let answer = ""
    let error = ""
    try {
      const res = await fetch("/api/jarvis", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ area, messages, page: path }) })
      if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").includes("ndjson")) {
        const j = (await res.json().catch(() => null)) as { message?: string } | null
        error = j?.message ?? "Jarvis kunne ikke svare. Genindlæs siden, og prøv igen."
      } else {
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ""
        const line = (l: string) => {
          if (!l.trim()) return
          const o = JSON.parse(l) as { t: string; text?: string; proposal?: { id: string; summary: string; details: string[] } }
          if (o.t === "step" && o.text) setSteps((s) => (s.includes(o.text!) ? s : [...s, o.text!]))
          if (o.t === "proposal" && o.proposal) cards.push({ ...o.proposal, state: "open" })
          if (o.t === "text") answer = o.text ?? ""
          if (o.t === "error") error = o.text ?? "Noget gik galt."
        }
        for (;;) {
          const { value, done } = await reader.read()
          buf += dec.decode(value, { stream: !done })
          const parts = buf.split("\n")
          buf = parts.pop() ?? ""
          parts.forEach(line)
          if (done) { line(buf); break }
        }
        if (!answer && !error) error = "Svaret blev afbrudt. Prøv igen."
      }
    } catch { error = navigator.onLine === false ? "Du er uden net. Prøv igen, når der er forbindelse." : "Forbindelsen blev afbrudt. Prøv igen." }
    setItems([...before, ...(answer || cards.length ? [{ role: "assistant" as const, text: answer, cards }] : []), ...(error ? [{ role: "assistant" as const, text: error, error: true }] : [])])
    setSteps([]); setBusy(false)
    if (answer && speak) say(answer)
  }

  async function decide(cardId: string, approve: boolean) {
    const patch = (p: Partial<Card>) => setItems((all) => all.map((i) => (i.cards ? { ...i, cards: i.cards.map((c) => (c.id === cardId ? { ...c, ...p } : c)) } : i)))
    patch({ state: "busy" })
    try {
      const res = await fetch("/api/jarvis/udfoer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: cardId, area, approve }) })
      const j = (await res.json()) as { ok: boolean; message: string }
      patch({ state: !j.ok ? "failed" : approve ? "done" : "cancelled", result: j.message })
      if (j.ok && approve) router.refresh()
    } catch { patch({ state: "failed", result: "Forbindelsen blev afbrudt. Tjek på siden, om det blev gjort, før du prøver igen." }) }
  }

  function talk() {
    if (listening) { rec.current?.stop(); return }
    const Api = speechApi()
    if (!Api) return
    window.speechSynthesis?.cancel()
    const r = new Api()
    r.lang = "da-DK"; r.interimResults = true; r.continuous = false
    let heard = ""
    r.onresult = (e) => { heard = Array.from(e.results).map((x) => x[0].transcript).join(" "); setText(heard) }
    r.onerror = (e) => setHint(e.error === "not-allowed" || e.error === "service-not-allowed" ? "Mikrofonen er ikke tilladt her. Brug mikrofonen på tastaturet i stedet." : e.error === "no-speech" ? "Jeg hørte ikke noget. Prøv igen." : "")
    r.onend = () => { setListening(false); rec.current = null; if (heard.trim()) askRef.current(heard) }
    rec.current = r
    setHint("")
    try { r.start(); setListening(true) } catch { setListening(false) }
  }
  const askRef = useRef(ask)
  askRef.current = ask

  const toggleSpeak = () => setSpeak((v) => { const n = !v; try { localStorage.setItem("jarvis:speak", n ? "1" : "0") } catch {} if (!n) window.speechSynthesis?.cancel(); return n })

  return (
    <div className={`jv jv-${area}`}>
      {!open && <button type="button" className="jv-fab" onClick={() => setOpen(true)} aria-label="Spørg Jarvis"><Sparkles aria-hidden="true" /></button>}
      {open && (
        <section className="jv-panel" role="dialog" aria-label="Jarvis">
          <header>
            <span className="jv-logo"><Sparkles aria-hidden="true" /></span>
            <strong>Jarvis</strong>
            <button type="button" onClick={toggleSpeak} aria-pressed={speak} aria-label={speak ? "Slå oplæsning fra" : "Læs svar op"} title={speak ? "Oplæsning er slået til" : "Læs svar op"}>{speak ? <Volume2 /> : <VolumeX />}</button>
            {items.length > 0 && <button type="button" onClick={() => { setItems([]); setHint("") }} disabled={busy} aria-label="Ny samtale" title="Ny samtale"><RotateCcw /></button>}
            <button type="button" onClick={() => setOpen(false)} aria-label="Luk"><X /></button>
          </header>
          <div className="jv-log" ref={box} aria-live="polite">
            {!items.length && (
              <div className="jv-start">
                <h2>Hvad kan jeg hjælpe med?</h2>
                <p>{area === "admin" ? "Jeg slår op i jeres egne data og kan gøre ting klar til dig. Intet sker, før du godkender." : "Jeg kan slå op i dine egne oplysninger og skrive til kontoret for dig."}</p>
                {starters[area].map((q) => <button key={q} type="button" onClick={() => ask(q)}>{q}</button>)}
              </div>
            )}
            {items.map((i, n) => (
              <div key={n} className={`jv-msg is-${i.role}${i.error ? " is-error" : ""}`}>
                {i.text && (i.role === "assistant" && !i.error ? <Markdown text={i.text} className="jv-md" /> : <p>{i.text}</p>)}
                {i.cards?.map((c) => (
                  <article key={c.id} className={`jv-card is-${c.state}`}>
                    <strong>{c.summary}</strong>
                    {c.details.length > 6 ? <details><summary>Vis alle {c.details.length}</summary><ul>{c.details.map((d, k) => <li key={k}>{d}</li>)}</ul></details> : c.details.filter(Boolean).map((d, k) => <p key={k}>{d}</p>)}
                    {c.state === "open" || c.state === "busy" ? (
                      <div className="jv-acts">
                        <button type="button" className="jv-yes" disabled={c.state === "busy"} onClick={() => decide(c.id, true)}>{c.state === "busy" ? <Loader2 className="jv-spin" /> : <Check />} Godkend</button>
                        <button type="button" disabled={c.state === "busy"} onClick={() => decide(c.id, false)}>Annullér</button>
                      </div>
                    ) : <p className="jv-result">{c.state === "done" ? "✓ " : ""}{c.result}</p>}
                  </article>
                ))}
              </div>
            ))}
            {busy && <div className="jv-steps" role="status"><Loader2 className="jv-spin" /> <span>{steps.length ? `${steps[steps.length - 1]}…` : "Tænker…"}</span></div>}
          </div>
          {hint && <p className="jv-hint" role="status">{hint}</p>}
          <form onSubmit={(e) => { e.preventDefault(); ask(text) }}>
            <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(text) } }} rows={1} maxLength={2000} placeholder={listening ? "Jeg lytter…" : "Spørg Jarvis"} aria-label="Spørg Jarvis" />
            {canTalk && !text.trim() || listening ? <button type="button" className={listening ? "is-live" : ""} onClick={talk} disabled={busy} aria-label={listening ? "Stop" : "Tal til Jarvis"}><Mic /></button> : <button type="submit" disabled={busy || !text.trim()} aria-label="Send"><Send /></button>}
          </form>
          <small className="jv-note">Jarvis er AI og kan tage fejl. Tjek vigtige ting.</small>
        </section>
      )}
    </div>
  )
}
