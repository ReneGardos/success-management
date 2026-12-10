"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Camera, ImagePlus, Loader2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { shrink } from "@/components/photo-upload"
import { createCustomerFeedback, customerUploadTarget, registerCustomerPhoto } from "@/app/kunde/actions"
import { createReportFeedback, feedbackUploadTarget, registerFeedbackPhoto } from "@/app/r/[token]/actions"

type Pick = { file: File; url: string }

/** Customer writes a message and attaches photos in one go (camera or library). */
export default function CustomerIssueForm({ locations, disabled, report, publicToken, doneBase }: {
  locations: { id: string; name: string }[]
  disabled?: boolean
  report?: { id: string; label: string }
  /** Set on the public report page (no login): uses the report link's own actions and asks for a name. */
  publicToken?: string
  /** Page to return to after sending (gets ?tak=<id>). Default: the portal's feedback page. */
  doneBase?: string
}) {
  const router = useRouter()
  const camera = useRef<HTMLInputElement>(null)
  const library = useRef<HTMLInputElement>(null)
  const [loc, setLoc] = useState(locations.length === 1 ? locations[0].id : "")
  const [text, setText] = useState("")
  const [name, setName] = useState("")
  const [picks, setPicks] = useState<Pick[]>([])
  const [busy, setBusy] = useState("")
  const [err, setErr] = useState("")
  useEffect(() => () => picks.forEach((p) => URL.revokeObjectURL(p.url)), []) // eslint-disable-line react-hooks/exhaustive-deps

  function add(files: FileList | null) {
    if (!files?.length) return
    setPicks((cur) => [...cur, ...Array.from(files).map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, 8))
    if (camera.current) camera.current.value = ""
    if (library.current) library.current.value = ""
  }

  async function send() {
    setErr("")
    if (text.trim().length < 2) return setErr("Skriv en kort besked om, hvad det drejer sig om.")
    setBusy("Sender…")
    try {
      const made = publicToken ? await createReportFeedback(publicToken, name, text) : await createCustomerFeedback(loc, text, report?.id)
      if (!made.ok || !made.id) throw new Error(made.message ?? "Beskeden blev ikke sendt.")
      const supabase = createClient()
      let failed = 0
      for (let i = 0; i < picks.length; i++) {
        setBusy(`Uploader billede ${i + 1} af ${picks.length}…`)
        try {
          const blob = await shrink(picks[i].file)
          const target = publicToken ? await feedbackUploadTarget(publicToken, made.id) : await customerUploadTarget(made.id)
          const { error } = await supabase.storage.from("org-photos").uploadToSignedUrl(target.path, target.token, blob, { contentType: "image/jpeg" })
          if (error) throw new Error(error.message)
          const res = publicToken ? await registerFeedbackPhoto(publicToken, made.id, target.path, "customer", "") : await registerCustomerPhoto(made.id, target.path, "customer", "")
          if (!res.ok) throw new Error(res.message)
        } catch { failed++ }
      }
      router.push(`${doneBase ?? "/kunde/feedback"}?tak=${made.id}${failed ? `&mangler=${failed}` : ""}#feedback`)
      router.refresh()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Noget gik galt. Prøv igen.")
      setBusy("")
    }
  }

  return (
    <div className="rv-form">
      <fieldset disabled={disabled || Boolean(busy)}>
        {publicToken && <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Jeres navn (valgfrit)" maxLength={120} aria-label="Navn" />}
        {report && <p className="pt-access" style={{ margin: 0 }}>Kommentar til rapporten fra {report.label}</p>}
        {!report && locations.length > 1 && <select value={loc} onChange={(e) => setLoc(e.target.value)} aria-label="Sted"><option value="">Vælg sted</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder="Beskriv hvad det drejer sig om – fx hvad der ikke er gjort ordentligt, eller noget vi skal være opmærksomme på." maxLength={2000} />
        {picks.length > 0 && (
          <div className="cif-files">
            {picks.map((p, i) => (
              <figure key={p.url}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={`Billede ${i + 1}`} />
                <button type="button" aria-label="Fjern billede" onClick={() => { URL.revokeObjectURL(p.url); setPicks((cur) => cur.filter((x) => x.url !== p.url)) }}>×</button>
              </figure>
            ))}
          </div>
        )}
        <div className="pt-cta">
          <button type="button" className="field-btn" onClick={() => camera.current?.click()}><Camera className="size-5" /> Tag billede</button>
          <button type="button" className="field-btn" onClick={() => library.current?.click()}><ImagePlus className="size-5" /> Vælg fra telefonen</button>
        </div>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => add(e.target.files)} />
        <input ref={library} type="file" accept="image/*" multiple hidden onChange={(e) => add(e.target.files)} />
        {err && <p className="field-err" role="alert">{err}</p>}
        <button type="button" className="field-btn field-btn-primary" onClick={send}>{busy ? <><Loader2 className="size-5 animate-spin" /> {busy}</> : `Send${picks.length ? ` med ${picks.length} billede${picks.length === 1 ? "" : "r"}` : ""}`}</button>
      </fieldset>
    </div>
  )
}
