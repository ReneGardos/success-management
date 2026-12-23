"use client"

import { useEffect, useId, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Check, Crosshair, Loader2, MapPin, Mic, Search, TriangleAlert, X } from "lucide-react"
import { createSmartLocation } from "@/app/admin/steder/actions"
import type { OfficialHit } from "@/lib/address"
import { metres } from "@/lib/geo"
import type { Boundary } from "@/lib/parcel"
import { bestPosition } from "@/lib/position"
import type { PropertyData } from "@/lib/property"
import { speechApi, type Recognition } from "@/lib/speech"
import MapView from "@/components/map-view"
import PropertyFacts from "@/components/property-facts"

type Customer = { id: string; label: string; contact: string | null; phone: string | null }
type Near = { id: string; name: string; address: string; lat: number; lng: number; metres: number }
type Details = {
  address: { id: string; label: string; street: string; number: string; lat: number; lng: number }
  property: PropertyData; problems: string[]; boundary: Boundary | null; groundLabel: string | null
  duplicates: { id: string; name: string; active: boolean }[]; near: Near[]; customerId: string | null; checklist: string | null
}
type Found = { hits: OfficialHit[]; streets: string[]; exact: OfficialHit | null; townMissed: boolean; problem: string | null; near?: Near | null }

async function ask<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T & { ok: boolean; message?: string }> {
  const r = await fetch("/api/admin/adresse", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal })
  const d = await r.json().catch(() => null)
  return d ?? { ok: false, message: "Opslaget fejlede. Prøv igen." }
}

/** One address field: type it, say it or use the phone's position → see what was found → approve. */
export default function AddLocation({ customers, checklists }: { customers: Customer[]; checklists: { key: string; name: string; count: number }[] }) {
  const router = useRouter()
  const listId = useId()
  const [q, setQ] = useState("")
  const [found, setFound] = useState<Found | null>(null)
  const [active, setActive] = useState(-1)
  const [d, setD] = useState<Details | null>(null)
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null)
  const [state, setState] = useState<"" | "search" | "details" | "gps">("")
  const [msg, setMsg] = useState("")
  const [byHand, setByHand] = useState(false)
  const [near, setNear] = useState<Near | null>(null)
  const [listening, setListening] = useState(false)
  const [canTalk, setCanTalk] = useState(false)
  const [customerId, setCustomerId] = useState("")
  const [name, setName] = useState("")
  const [contact, setContact] = useState({ name: "", phone: "" })
  const [checklist, setChecklist] = useState("")
  const [twice, setTwice] = useState(false)
  const [saving, startSave] = useTransition()
  const rec = useRef<Recognition | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const running = useRef<AbortController | null>(null)
  /** Text put in the field by a choice or by speech: it is not looked up again as if it were typed. */
  const quiet = useRef("")

  useEffect(() => { setCanTalk(Boolean(speechApi())); return () => { rec.current?.stop(); running.current?.abort() } }, [])

  // Suggestions while typing. Only the newest question may answer.
  useEffect(() => {
    if (d || listening || q === quiet.current || q.trim().length < 3) return
    const t = setTimeout(() => search(q, false), 280)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, d, listening])

  async function search(text: string, open: boolean) {
    running.current?.abort()
    const c = new AbortController()
    running.current = c
    setState("search"); setMsg(""); setByHand(false)
    try {
      const r = await ask<Found>({ q: text }, c.signal)
      if (c.signal.aborted) return
      setState("")
      if (!r.ok) return setMsg(r.message ?? "Opslaget fejlede. Prøv igen.")
      setFound(r); setActive(-1)
      if (open && r.exact) return choose(r.exact)
      if (r.problem) { setMsg(r.problem); setByHand(true) }
      else if (r.townMissed) setMsg("Adressen blev ikke fundet i den by. Er det en af disse?")
      else if (!r.hits.length && !r.streets.length) { setMsg("Ingen adresse fundet. Tjek stavemåden, eller opret stedet uden opslag."); setByHand(true) }
    } catch { if (!c.signal.aborted) { setState(""); setMsg("Forbindelsen blev afbrudt. Prøv igen.") } }
  }

  /** The register is only a help: carry what was written over to the ordinary form. The position is found when it is saved. */
  function withoutLookup() {
    const form = document.getElementById("uden-opslag") as HTMLDetailsElement | null
    if (!form) return
    form.open = true
    const address = form.querySelector<HTMLInputElement>('input[name="address"]'), title = form.querySelector<HTMLInputElement>('input[name="name"]')
    if (address) address.value = q.trim()
    if (title && !title.value) title.value = q.split(",")[0].trim()
    form.scrollIntoView({ behavior: "smooth", block: "start" })
    title?.focus({ preventScroll: true })
  }

  async function choose(h: { id: string; label: string }) {
    running.current?.abort()
    const c = new AbortController()
    running.current = c
    quiet.current = h.label
    setQ(h.label); setFound(null); setMsg(""); setNear(null); setState("details")
    try {
      const r = await ask<Details>({ id: h.id }, c.signal)
      if (c.signal.aborted) return
      setState("")
      if (!r.ok) { setByHand(true); return setMsg(r.message ?? "Adressen kunne ikke hentes.") }
      const customer = customers.find((x) => x.id === r.customerId)
      setD(r); setPoint({ lat: r.address.lat, lng: r.address.lng }); setTwice(false)
      setCustomerId(customer?.id ?? ""); setName(customer?.label ?? `${r.address.street} ${r.address.number}`)
      setContact({ name: customer?.contact ?? "", phone: customer?.phone ?? "" }); setChecklist(r.checklist ?? "")
    } catch { if (!c.signal.aborted) { setState(""); setMsg("Forbindelsen blev afbrudt. Prøv igen.") } }
  }

  function talk() {
    if (listening) return rec.current?.stop()
    const Api = speechApi()
    if (!Api) return
    const r = new Api()
    r.lang = "da-DK"; r.interimResults = true; r.continuous = false
    let heard = ""
    r.onresult = (e) => { heard = Array.from(e.results).map((x) => x[0].transcript).join(" "); setQ(heard) }
    r.onerror = (e) => setMsg(e.error.includes("not-allowed") ? "Mikrofonen er ikke tilladt her. Brug mikrofonen på tastaturet i stedet." : e.error === "no-speech" ? "Jeg hørte ikke noget. Prøv igen." : "")
    r.onend = () => { quiet.current = heard; setListening(false); rec.current = null; if (heard.trim()) search(heard, true) }
    rec.current = r
    reset()
    try { r.start(); setListening(true) } catch { setListening(false) }
  }

  async function here() {
    reset(); setState("gps")
    const { pos, problem } = await bestPosition({ good: 15, ok: 40, settleMs: 4000, maxMs: 12000 })
    if (!pos) { setState(""); return setMsg(problem === "denied" ? "Du har ikke givet adgang til placering. Skriv adressen i stedet." : "Positionen blev ikke fundet. Skriv adressen i stedet.") }
    try {
      const r = await ask<Found>({ lat: pos.lat, lng: pos.lng })
      setState("")
      if (!r.ok || r.problem) return setMsg(r.message ?? r.problem ?? "")
      setFound(r); setNear(r.near ?? null)
      setMsg(r.hits.length ? `Du er tæt på (±${Math.round(pos.accuracy)} m). Vælg adressen.` : "Ingen adresse fundet her. Skriv den i stedet.")
    } catch { setState(""); setMsg("Forbindelsen blev afbrudt. Prøv igen.") }
  }

  function reset() { running.current?.abort(); setD(null); setFound(null); setMsg(""); setNear(null); setState(""); quiet.current = ""; setQ("") }
  function pickCustomer(id: string) {
    const old = customers.find((x) => x.id === customerId), next = customers.find((x) => x.id === id)
    // Only what was suggested is replaced, never what the person has written.
    const plain = d ? `${d.address.street} ${d.address.number}` : ""
    if (name === (old?.label ?? plain)) setName(next?.label ?? plain)
    setContact((c) => ({ name: !c.name || c.name === old?.contact ? next?.contact ?? "" : c.name, phone: !c.phone || c.phone === old?.phone ? next?.phone ?? "" : c.phone }))
    setCustomerId(id)
  }
  const save = () => startSave(async () => {
    if (!d) return
    setMsg("")
    const r = await createSmartLocation({ addressId: d.address.id, name, customerId: customerId || null, contactName: contact.name, contactPhone: contact.phone, checklist: checklist || null, point, allowDuplicate: twice }).catch(() => null)
    if (!r) return setMsg("Stedet blev måske ikke gemt. Tjek listen, før du prøver igen.")
    if (!r.ok) return setMsg(r.message)
    router.push(`/admin/steder/${r.id}?oprettet=1`)
  })

  const hits = found?.hits ?? []
  const open = !d && (hits.length > 0 || (found?.streets.length ?? 0) > 0)
  const moved = d && point && (Math.abs(point.lat - d.address.lat) > 1e-6 || Math.abs(point.lng - d.address.lng) > 1e-6)
  const blocked = Boolean(d?.duplicates.length) && !twice

  return (
    <section className="al" aria-label="Tilføj sted">
      <div className="al-field">
        <Search className="al-lead" aria-hidden="true" />
        <input
          ref={input} value={q} onChange={(e) => { const v = e.target.value; setD(null); setNear(null); quiet.current = ""; if (v.trim().length < 3) { running.current?.abort(); setFound(null); setMsg(""); setState("") } setQ(v) }} placeholder={listening ? "Jeg lytter…" : "Skriv eller sig en adresse"} aria-label="Adresse" autoComplete="off" enterKeyHint="search"
          role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && hits.length) { e.preventDefault(); setActive((i) => (i + 1) % hits.length) }
            else if (e.key === "ArrowUp" && hits.length) { e.preventDefault(); setActive((i) => (i <= 0 ? hits.length - 1 : i - 1)) }
            else if (e.key === "Enter") { e.preventDefault(); if (hits[active]) choose(hits[active]); else if (q.trim().length >= 3) search(q, true) }
            else if (e.key === "Escape") setFound(null)
          }}
        />
        {q && !listening && <button type="button" onClick={() => { reset(); input.current?.focus() }} aria-label="Ryd"><X /></button>}
        {canTalk && <button type="button" className={listening ? "is-live" : ""} onClick={talk} aria-label={listening ? "Stop" : "Sig adressen"}><Mic /></button>}
        <button type="button" onClick={here} disabled={state === "gps"} aria-label="Brug min position" title="Brug min position">{state === "gps" ? <Loader2 className="al-spin" /> : <Crosshair />}</button>
      </div>
      {!d && !q && !msg && !state && <p className="al-hint">Fx “Danmarksgade 31, 7430 Ikast”. Resten finder systemet selv.</p>}

      {open && (
        <ul className="al-hits" id={listId} role="listbox" aria-label="Adresser">
          {hits.map((h, i) => <li key={h.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "is-on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(h)}><MapPin aria-hidden="true" /> {h.label}</li>)}
          {!hits.length && found?.streets.map((s) => <li key={s} role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => { setQ(`${s} `); input.current?.focus() }}><MapPin aria-hidden="true" /> {s} <small>skriv husnummer</small></li>)}
        </ul>
      )}
      {state === "details" && <p className="al-wait" role="status"><Loader2 className="al-spin" /> Henter position, matrikel og bygning…</p>}
      {state === "gps" && <p className="al-wait" role="status">Finder din position…</p>}
      {near && <p className="al-hint">Nærmeste sted hos jer: <a href={`/admin/steder/${near.id}`}>{near.name}</a> ({metres(near.metres)})</p>}

      {d && point && (
        <div className="al-found">
          {d.duplicates.length > 0 && (
            <div className="al-dup" role="alert">
              <TriangleAlert aria-hidden="true" />
              <div><strong>Stedet ser ud til at findes i forvejen</strong><p>{d.duplicates.map((x, i) => <span key={x.id}>{i > 0 && ", "}<a href={`/admin/steder/${x.id}`}>{x.name}</a>{x.active ? "" : " (inaktivt)"}</span>)}</p>
                <label><input type="checkbox" checked={twice} onChange={(e) => setTwice(e.target.checked)} /> Opret alligevel, fx en anden etage</label></div>
            </div>
          )}
          <div className="al-cols">
            <div>
              <MapView key={d.address.id} point={point} onMove={setPoint} boundary={d.boundary} dots={d.near.filter((n) => n.metres > 1)} label={`Kort over ${d.address.label}`} />
              <p className="al-hint">{moved ? <>Markøren er flyttet. <button type="button" className="al-link" onClick={() => setPoint({ lat: d.address.lat, lng: d.address.lng })}>Sæt den tilbage</button></> : "Træk markøren, hvis indgangen ligger et andet sted."} {point.lat.toFixed(5)}, {point.lng.toFixed(5)}</p>
              {d.near.length > 0 && <p className="al-hint">Nærmest hos jer: {d.near.slice(0, 3).map((n) => `${n.name} (${metres(n.metres)})`).join(", ")}</p>}
            </div>
            <div>
              <PropertyFacts data={d.property} />
              {d.problems.map((p) => <p key={p} className="al-hint">{p}</p>)}
            </div>
          </div>
          <div className="admin-form-grid">
            <label>Kunde<select value={customerId} onChange={(e) => pickCustomer(e.target.value)}><option value="">Ingen kunde valgt</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
            <label>Navn på stedet<input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} /></label>
            <label>Kontaktperson<input value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} maxLength={120} /></label>
            <label>Telefon<input type="tel" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} maxLength={40} /></label>
            <label className="span-2">Tjekliste{d.checklist && checklist === d.checklist ? " (foreslået ud fra bygningen)" : ""}<select value={checklist} onChange={(e) => setChecklist(e.target.value)}><option value="">Vent med tjeklisten</option>{checklists.map((c) => <option key={c.key} value={c.key}>{c.name} ({c.count} opgaver)</option>)}</select></label>
          </div>
          <div className="al-acts">
            <button type="button" className="admin-primary" onClick={save} disabled={saving || blocked || !name.trim()}>{saving ? <Loader2 className="al-spin" /> : <Check />} {saving ? "Opretter…" : "Godkend og opret"}</button>
            <button type="button" className="al-cancel" onClick={reset} disabled={saving}>Annullér</button>
          </div>
        </div>
      )}
      {msg && <p className="al-msg" role="status">{msg}</p>}
      {msg && byHand && q.trim().length > 2 && <button type="button" className="crm-btn al-byhand" onClick={withoutLookup}>Opret uden opslag</button>}
    </section>
  )
}
