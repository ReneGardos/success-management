"use client"

import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, ArrowRight, Camera, Check, LogOut, Minus } from "lucide-react"
import { finishShift, saveTick } from "@/app/medarbejder/tjek-ud/actions"
import { registerItemPhoto, registerShiftPhoto, reportUploadTarget, shiftUploadTarget } from "@/app/medarbejder/rapport/actions"
import ItemPhotos from "@/components/item-photos"
import PhotoUpload from "@/components/photo-upload"
import { Elapsed } from "@/components/live-clock"
import { colleagueNote, skipReasons, unanswered, type FinishPayload } from "@/lib/finish"
import { clock, enqueue, looksOffline } from "@/lib/offline-queue"
import { bestPosition } from "@/lib/position"

type Item = { id: string; label: string; area: string | null; done: boolean; reason: string; needsPhoto: boolean; photos: { id: string; url: string; kind: string }[] }
type Answer = { done: boolean; reason: string; open?: boolean }

/** The checklist during the shift and the way out: 1) every task answered, 2) anything special, 3) time and check-out. */
export default function ShiftFinish({ entryId, jobId, reportId, checkInAt, items, products, required, reportNote }: {
  entryId: string; jobId: string; reportId: string; checkInAt: string; items: Item[]; products: { id: string; name: string }[]; required: boolean; reportNote: string
}) {
  const router = useRouter()
  const draftKey = `sm-finish-${entryId}`
  const [step, setStep] = useState(1)
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => Object.fromEntries(items.map((i) => [i.id, { done: i.done, reason: i.reason }])))
  const [note, setNote] = useState(reportNote)
  const [office, setOffice] = useState("")
  const [missing, setMissing] = useState<string[]>([])
  const [pause, setPause] = useState(0)
  const [km, setKm] = useState("")
  const [workDone, setWorkDone] = useState(true)
  const [skipping, setSkipping] = useState(false)
  const [skipReason, setSkipReason] = useState("")
  const [showOpen, setShowOpen] = useState(false)
  const [msg, setMsg] = useState("")
  const [ended, setEnded] = useState<{ title: string; text: string } | null>(null)
  const [pending, start] = useTransition()
  const saves = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  // A draft on the phone, so a reload or a dead battery without a connection does not lose the ticks.
  useEffect(() => {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) ?? "null") as { answers?: Record<string, Answer>; note?: string; office?: string; missing?: string[]; pause?: number; km?: string } | null
      if (!d) return
      setAnswers((a) => Object.fromEntries(Object.entries(a).map(([id, v]) => [id, d.answers?.[id] && !v.done && !v.reason ? d.answers[id] : v])))
      if (d.note) setNote(d.note)
      if (d.office) setOffice(d.office)
      if (Array.isArray(d.missing)) setMissing(d.missing)
      if (d.pause) setPause(d.pause)
      if (d.km) setKm(d.km)
    } catch {}
  }, [draftKey])
  useEffect(() => { try { localStorage.setItem(draftKey, JSON.stringify({ answers, note, office, missing, pause, km })) } catch {} }, [draftKey, answers, note, office, missing, pause, km])

  function answer(id: string, a: Answer) {
    setMsg("")
    setAnswers((prev) => ({ ...prev, [id]: a }))
    const old = saves.current.get(id)
    if (old) clearTimeout(old)
    // Everything is sent again at check-out, so a failed save here is harmless.
    saves.current.set(id, setTimeout(() => { saveTick(id, a.done, a.reason).catch(() => {}) }, 500))
  }

  const openIds = useMemo(() => new Set(unanswered(items.map((i) => ({ id: i.id, done: answers[i.id]?.done ?? false, reason: answers[i.id]?.reason ?? "", needsPhoto: i.needsPhoto, hasPhoto: i.photos.length > 0 })))), [items, answers])
  const doneCount = items.filter((i) => answers[i.id]?.done).length
  const undone = items.filter((i) => !answers[i.id]?.done)
  const answered = items.length - openIds.size
  const areas = useMemo(() => {
    const m = new Map<string, Item[]>()
    for (const i of items) m.set(i.area || "Opgaver", [...(m.get(i.area || "Opgaver") ?? []), i])
    return [...m]
  }, [items])

  const go = (n: number) => { setMsg(""); setStep(n); window.scrollTo({ top: 0 }) }
  function next() {
    // Without a connection a required photo cannot be uploaded: that alone does not keep anyone on site.
    const offline = navigator.onLine === false
    const blocking = items.filter((i) => openIds.has(i.id) && !(offline && answers[i.id]?.done))
    if (required && blocking.length) {
      setShowOpen(true)
      setMsg(`${blocking.length} ${blocking.length === 1 ? "opgave mangler" : "opgaver mangler"} svar${blocking.some((i) => answers[i.id]?.done) ? " eller billede" : ""}.`)
      document.getElementById(`sf-${blocking[0].id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })
      return
    }
    go(2)
  }

  function finish() {
    start(async () => {
      const at = new Date().toISOString()
      saves.current.forEach(clearTimeout)
      const payload: FinishPayload = {
        entryId,
        items: items.map((i) => ({ id: i.id, done: answers[i.id]?.done ?? false, reason: answers[i.id]?.reason ?? "" })),
        reportNote: note, officeNote: office, breakMin: pause, km: Number(km.replace(",", ".")) || 0, missing, skipReason: skipping ? skipReason.trim() : "", workDone,
      }
      setMsg("Finder din position…")
      const { pos } = await bestPosition({ maxMs: 8000 })
      const over = (title: string, text: string) => { try { localStorage.removeItem(draftKey) } catch {} navigator.vibrate?.(40); setEnded({ title, text }); window.scrollTo({ top: 0 }) }
      const park = async () => {
        await enqueue({ type: "finish", payload, pos, at })
        over(`Tjekket ud kl. ${clock(at)}`, "Der er ikke net lige nu. Alt er gemt på telefonen og sendes automatisk, når der er forbindelse. Luk ikke appen helt.")
      }
      try {
        if (navigator.onLine === false) return await park()
        const r = await finishShift(payload, pos)
        if (r.ok) return over("Du er tjekket ud", skipping ? "Kontoret har fået besked om, at tjeklisten mangler." : `${doneCount} af ${items.length} opgaver udført. Rapporten er sendt.`)
        setMsg(r.message)
        if (r.open?.length) { setShowOpen(true); setStep(1) }
      } catch (e) {
        if (looksOffline(e)) await park().catch(() => setMsg("Kunne ikke tjekke ud. Prøv igen."))
        else setMsg("Kunne ikke tjekke ud. Prøv igen.")
      }
    })
  }

  if (ended) return (
    <section className="pt-card sf-end" role="status">
      <span className="sf-end-ic"><Check className="size-8" /></span>
      <h1>{ended.title}</h1>
      <p>{ended.text}</p>
      <button type="button" className="field-btn field-btn-primary" onClick={() => { router.push("/medarbejder"); router.refresh() }}>Til forsiden</button>
    </section>
  )

  return (
    <div className="sf">
      <div className="sf-top">
        <div className="sf-top-row"><strong>{step === 1 ? "Tjekliste" : step === 2 ? "Var der noget særligt?" : "Tjek ud"}</strong><span>Trin {step} af 3 · <Elapsed since={checkInAt} /></span></div>
        <div className="sf-bar" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={answered} aria-label="Tjekliste"><i style={{ width: `${items.length ? (answered / items.length) * 100 : 100}%` }} /></div>
        <small>{answered} af {items.length} opgaver besvaret</small>
      </div>

      {step === 1 && (
        <>
          {areas.map(([area, list]) => (
            <section key={area} className="pt-card sf-area">
              <h2>{area} <small>{list.filter((i) => answers[i.id]?.done).length}/{list.length}</small></h2>
              <ul>
                {list.map((i) => {
                  const a = answers[i.id] ?? { done: false, reason: "" }
                  const no = !a.done && (a.open || a.reason.length > 0)
                  const isOpen = showOpen && openIds.has(i.id)
                  return (
                    <li key={i.id} id={`sf-${i.id}`} className={`${a.done ? "is-done" : no ? "is-no" : ""}${isOpen ? " is-open" : ""}`}>
                      <div className="sf-row">
                        <button type="button" className="sf-tick" aria-pressed={a.done} onClick={() => answer(i.id, { done: !a.done, reason: "" })}>
                          <i aria-hidden="true">{a.done && <Check className="size-5" />}</i>
                          <span>{i.label}{i.needsPhoto && <small><Camera className="size-3 inline" /> Kræver billede</small>}{a.done && a.reason ? <small>{a.reason}</small> : null}</span>
                        </button>
                        {!a.done && <button type="button" className="sf-no" aria-pressed={no} onClick={() => answer(i.id, { done: false, reason: "", open: !no })}><Minus className="size-4" /> Ikke lavet</button>}
                      </div>
                      {no && (
                        <div className="sf-why">
                          <span>Hvorfor ikke?</span>
                          <div className="sf-chips">
                            {skipReasons.map((r) => <button key={r} type="button" aria-pressed={a.reason === r} onClick={() => answer(i.id, { done: false, reason: r, open: true })}>{r}</button>)}
                            <button type="button" onClick={() => answer(i.id, { done: true, reason: colleagueNote })}>En kollega har lavet det</button>
                          </div>
                          <input value={skipReasons.includes(a.reason as (typeof skipReasons)[number]) ? "" : a.reason} onChange={(e) => answer(i.id, { done: false, reason: e.target.value, open: true })} maxLength={300} placeholder="Eller skriv selv" aria-label={`Årsag til, at “${i.label}” ikke er lavet`} />
                        </div>
                      )}
                      {(i.needsPhoto || i.photos.length > 0) && <ItemPhotos thumbs={i.photos} requestTarget={reportUploadTarget.bind(null, reportId)} register={registerItemPhoto.bind(null, reportId, i.id)} />}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {msg && <p className="field-err" role="alert">{msg}</p>}
          <button type="button" className="field-btn field-btn-primary sf-next" onClick={next}>{openIds.size && required ? `Videre til tjek ud (${openIds.size} mangler)` : "Videre til tjek ud"} <ArrowRight className="size-5" /></button>
          {required && openIds.size > 0 && (
            <details className="sf-skip">
              <summary>Jeg kan ikke gå listen igennem nu</summary>
              <p>Skriv hvorfor. Du kan tjekke ud, men kontoret får besked, og rapporten skal udfyldes bagefter.</p>
              <input value={skipReason} onChange={(e) => setSkipReason(e.target.value)} maxLength={200} placeholder="Fx syg, akut hjem" aria-label="Årsag" />
              <button type="button" className="field-btn" disabled={skipReason.trim().length < 3} onClick={() => { setSkipping(true); go(3) }}>Tjek ud uden tjekliste</button>
            </details>
          )}
        </>
      )}

      {step === 2 && (
        <>
          <section className="pt-card">
            <h2><Camera className="size-4 inline" /> Billeder <small>valgfrit</small></h2>
            <p className="pt-muted" style={{ marginTop: 0 }}>Er noget i stykker eller ud over det sædvanlige, så tag et billede.</p>
            <PhotoUpload requestTarget={shiftUploadTarget.bind(null, jobId)} register={registerShiftPhoto.bind(null, jobId)} offlineJobId={jobId} label="Tag billede" kinds={[{ value: "after", label: "Efter" }, { value: "issue", label: "Problem" }, { value: "unusual", label: "Usædvanligt" }, { value: "before", label: "Før" }]} />
          </section>
          {products.length > 0 && (
            <section className="pt-card">
              <h2>Mangler der noget på stedet? <small>valgfrit</small></h2>
              <div className="sf-chips">{products.map((p) => <button key={p.id} type="button" aria-pressed={missing.includes(p.id)} onClick={() => setMissing((m) => (m.includes(p.id) ? m.filter((x) => x !== p.id) : [...m, p.id]))}>{p.name}</button>)}</div>
            </section>
          )}
          <section className="pt-card sf-notes">
            <label>Besked til kontoret <small>ses kun internt</small><textarea rows={2} value={office} onChange={(e) => setOffice(e.target.value)} maxLength={2000} placeholder="Fx: Vi skal bruge en time mere her" /></label>
            <label>Bemærkning i rapporten <small>kunden kan læse den</small><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} placeholder="Fx: Der var åbne vinduer på 1. sal – vi har lukket dem" /></label>
          </section>
          <div className="sf-nav"><button type="button" className="field-btn" onClick={() => go(1)}><ArrowLeft className="size-5" /> Tilbage</button><button type="button" className="field-btn field-btn-primary" onClick={() => go(3)}>Videre <ArrowRight className="size-5" /></button></div>
        </>
      )}

      {step === 3 && (
        <>
          <section className="pt-card sf-sum">
            {skipping ? <p className="co-warn">Du tjekker ud uden tjekliste: “{skipReason}”</p> : (
              <>
                <h2>{doneCount} af {items.length} opgaver udført</h2>
                {undone.length > 0 && <ul>{undone.map((i) => <li key={i.id}><strong>{i.label}</strong><small>{answers[i.id]?.reason || "Ikke besvaret"}</small></li>)}</ul>}
                {missing.length > 0 && <p>Mangler: {products.filter((p) => missing.includes(p.id)).map((p) => p.name).join(", ")}</p>}
              </>
            )}
          </section>
          <section className="pt-card sf-notes">
            <div><strong>Pause</strong><div className="sf-chips">{[0, 15, 30, 45, 60].map((m) => <button key={m} type="button" aria-pressed={pause === m} onClick={() => setPause(m)}>{m ? `${m} min` : "Ingen"}</button>)}</div></div>
            <label>Kørsel i egen bil (km)<input inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value.replace(/[^\d,.]/g, ""))} placeholder="0" /></label>
            <label className="sf-check"><input type="checkbox" checked={workDone} onChange={(e) => setWorkDone(e.target.checked)} /> Opgaven er helt færdig</label>
          </section>
          {msg && <p className={pending ? "pt-muted" : "field-err"} role="status">{msg}</p>}
          <button type="button" className="field-btn field-btn-primary sf-next" disabled={pending} onClick={finish}><LogOut className="size-5" /> {pending ? "Tjekker ud…" : skipping ? "Tjek ud" : "Send rapport og tjek ud"}</button>
          <button type="button" className="field-btn" disabled={pending} onClick={() => { const back = skipping ? 1 : 2; setSkipping(false); go(back) }}><ArrowLeft className="size-5" /> Tilbage</button>
          <p className="pt-muted sf-hint">Din tid stopper, når du trykker på knappen. Positionen gemmes sammen med tidspunktet.</p>
        </>
      )}
    </div>
  )
}
