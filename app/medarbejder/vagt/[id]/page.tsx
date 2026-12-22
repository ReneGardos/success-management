import Link from "next/link"
import { notFound } from "next/navigation"
import { AlarmClock, ArrowLeft, CalendarDays, Camera, Car, Check, ClipboardList, Clock, Info, KeyRound, ListChecks, MapPin, MessageCircle, MessageSquareWarning, Navigation, PackageOpen, Phone, Users } from "lucide-react"
import { createAdminClient } from "@/lib/supabase/admin"
import { employeePortal } from "@/lib/portal"
import { loadShifts, shiftAddress, shiftName } from "@/lib/backend/shifts"
import { loadReport, photoKindLabels, signedUrls } from "@/lib/backend/reports"
import { mapsLink } from "@/lib/geo"
import { formatDay, formatTime, todayLocal } from "@/lib/time"
import SlideCheckIn from "@/components/slide-check-in"
import GeoStatus from "@/components/geo-status"
import { OnMyWay, RevealCodes } from "@/components/shift-extras"
import PhotoUpload from "@/components/photo-upload"
import { Countdown, Elapsed } from "@/components/live-clock"
import { DeclineOffer, OfferShift, TakeOver } from "@/components/handover-actions"
import { listStaff } from "@/lib/backend/staff"
import { registerShiftPhoto, shiftUploadTarget } from "../../rapport/actions"

export const dynamic = "force-dynamic"
export const metadata = { title: "Vagt" }

const statusLabels: Record<string, string> = { scheduled: "Planlagt", in_progress: "I gang", completed: "Udført", cancelled: "Aflyst" }
const tel = (n: string) => `tel:${n.replace(/\s+/g, "")}`

export default async function ShiftDetail({ params }: { params: Promise<{ id: string }> }) {
  const p = await employeePortal()
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const db = createAdminClient()
  const { data: row } = await db.from("jobs").select("scheduled_start").eq("org_id", p.org.id).eq("id", id).maybeSingle()
  if (!row?.scheduled_start) notFound()
  const t = new Date(row.scheduled_start).getTime()
  const { shifts } = await loadShifts(p.org.id, new Date(t - 1000).toISOString(), new Date(t + 1000).toISOString(), { onlyIds: [id] })
  const s = shifts[0]
  if (!s) notFound()
  const mine = s.employeeIds.includes(p.userId)
  // Codes and access details are only for people on the shift (and the office).
  const trusted = mine || p.role === "admin"
  const loc = s.location
  const none = Promise.resolve({ data: [] as never[] })
  const [{ data: handovers }, { data: colleagues }, { data: tasks }, { data: entry }, { data: myReport }, { data: lastReports }, { data: stock }, { data: complaints }] = await Promise.all([
    db.from("shift_handovers").select("id, employee_id, status, target_employee_id, reason").eq("org_id", p.org.id).eq("job_id", id).eq("status", "open"),
    s.employeeIds.length ? db.from("profiles").select("id, full_name, phone").in("id", s.employeeIds) : none,
    s.location_id ? db.from("location_tasks").select("label, area").eq("org_id", p.org.id).eq("location_id", s.location_id).eq("active", true).order("position").limit(60) : none,
    db.from("time_entries").select("id, check_in_at, check_out_at, check_in_distance_m, method").eq("org_id", p.org.id).eq("employee_id", p.userId).eq("job_id", id).order("check_in_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("cleaning_reports").select("id, status").eq("org_id", p.org.id).eq("job_id", id).eq("employee_id", p.userId).maybeSingle(),
    s.location_id && trusted ? db.from("cleaning_reports").select("id, note, submitted_at, job_id").eq("org_id", p.org.id).eq("location_id", s.location_id).eq("status", "submitted").neq("job_id", id).order("submitted_at", { ascending: false }).limit(1) : none,
    s.location_id && trusted ? db.from("location_products").select("status, product:products(name)").eq("org_id", p.org.id).eq("location_id", s.location_id).neq("status", "ok") : none,
    s.location_id && trusted ? db.from("customer_feedback").select("id, message, created_at").eq("org_id", p.org.id).eq("location_id", s.location_id).eq("status", "open").order("created_at", { ascending: false }).limit(3) : none,
  ])
  const report = myReport ? await loadReport(p.org.id, String(myReport.id)) : null
  const last = (lastReports ?? [])[0] as { id: string; note: string | null; submitted_at: string | null } | undefined
  const { data: lastMissed } = last ? await db.from("cleaning_report_items").select("label, note").eq("org_id", p.org.id).eq("report_id", last.id).eq("done", false).limit(8) : { data: [] }
  const complaintIds = (complaints ?? []).map((c) => String(c.id))
  const { data: complaintPhotos } = complaintIds.length ? await db.from("photos").select("id, feedback_id, path").eq("org_id", p.org.id).in("feedback_id", complaintIds) : { data: [] }
  const complaintUrls = await signedUrls((complaintPhotos ?? []).map((ph) => String(ph.path)))

  const myOffer = (handovers ?? []).find((h) => h.employee_id === p.userId)
  // Offers from others that I may take: open to everyone, or addressed to me.
  const otherOffer = (handovers ?? []).find((h) => h.employee_id !== p.userId && (!h.target_employee_id || h.target_employee_id === p.userId))
  const askedMe = otherOffer?.target_employee_id === p.userId
  const { staff: allStaff } = mine || askedMe || myOffer?.target_employee_id ? await listStaff(p.org.id) : { staff: [] as { id: string; name: string }[] }
  const swapWith = allStaff.filter((x) => x.id !== p.userId && !s.employeeIds.includes(x.id)).map((x) => ({ id: x.id, name: x.name }))
  const askedName = myOffer?.target_employee_id ? allStaff.find((x) => x.id === myOffer.target_employee_id)?.name ?? "Din kollega" : null
  const askerName = otherOffer ? allStaff.find((x) => x.id === otherOffer.employee_id)?.name?.split(" ")[0] ?? "En kollega" : ""
  const { data: anyOpen } = await db.from("time_entries").select("id, job_id").eq("org_id", p.org.id).eq("employee_id", p.userId).is("check_out_at", null).maybeSingle()
  // "Today" also covers night shifts: from 2 h before start until 2 h after the planned end, even past midnight.
  const endMs = s.scheduled_end ? new Date(s.scheduled_end).getTime() : t + 8 * 3600000
  const isToday = new Date(s.scheduled_start!).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" }) === todayLocal() || (Date.now() >= t - 2 * 3600000 && Date.now() <= endMs + 2 * 3600000)
  const checkedIn = Boolean(entry && !entry.check_out_at)
  const checkedOut = Boolean(entry?.check_out_at)
  const canCheckIn = mine && !p.preview && isToday && !checkedIn && !anyOpen && s.status !== "completed" && s.status !== "cancelled"
  const addr = shiftAddress(s)
  const hours = s.scheduled_end ? Math.round(((new Date(s.scheduled_end).getTime() - t) / 3600000) * 10) / 10 : null

  // Checklist: my report's ticks if I have started it, otherwise the location's tasks.
  type Line = { label: string; done: boolean | null; note: string | null }
  const grouped = new Map<string, Line[]>()
  const push = (area: string | null, line: Line) => grouped.set(area || "Opgaver", [...(grouped.get(area || "Opgaver") ?? []), line])
  if (report) for (const it of report.items) push(it.area, { label: it.label, done: it.done, note: it.note })
  else for (const tk of tasks ?? []) push(tk.area, { label: tk.label, done: null, note: null })
  const doneCount = report ? report.items.filter((i) => i.done).length : 0
  const total = report ? report.items.length : (tasks ?? []).length
  const photos = (report?.photos ?? []).filter((ph) => ph.url && ph.kind !== "signature")
  const submitted = report?.status === "submitted"
  const hasAccess = Boolean(loc && (loc.door_code || loc.alarm_code || loc.key_info || loc.parking_info || loc.access_notes))

  return (
    <main className="pt-page">
      <Link href="/medarbejder/vagter" className="pt-link"><ArrowLeft className="size-4 inline" /> Vagter</Link>
      <section className={`sd-hero s-${s.status}${checkedIn ? " is-live" : ""}`}>
        <p><CalendarDays className="size-4 inline" /> <span style={{ textTransform: "capitalize" }}>{formatDay(s.scheduled_start!)}</span></p>
        <h1>{shiftName(s)}</h1>
        <div className="sd-time">
          <span><Clock className="size-5 inline" /> {formatTime(s.scheduled_start!)}{s.scheduled_end ? `–${formatTime(s.scheduled_end)}` : ""}{hours ? ` · ${String(hours).replace(".", ",")} t` : ""}</span>
          <span className={`pt-pill s-${s.status}`}>{statusLabels[s.status] ?? s.status}</span>
        </div>
        {checkedIn ? <p className="sd-big"><span className="pt-dot" /> Tjekket ind kl. {formatTime(entry!.check_in_at)} · <Elapsed since={entry!.check_in_at} /></p>
          : checkedOut ? <p className="sd-big"><Check className="size-5" /> Ind {formatTime(entry!.check_in_at)} · ud {formatTime(entry!.check_out_at!)}</p>
          : s.status === "scheduled" && t > Date.now() ? <p className="sd-big">Starter <Countdown until={s.scheduled_start!} /></p> : null}
        {entry && <p>{entry.method === "qr" ? "Tjekket ind med QR-skilt" : entry.check_in_distance_m !== null ? `GPS ved check-in: ${entry.check_in_distance_m} m fra stedet` : "Tjekket ind uden GPS"}</p>}
      </section>

      {mine && !p.preview && (
        <section className="pt-card sd-actions">
          {checkedIn ? (
            <>
              <h2>Du er i gang</h2>
              <Link href={`/medarbejder/vagt/${s.id}/tjek-ud`} className="field-btn field-btn-primary"><ClipboardList className="size-5" /> {total ? `Tjekliste og tjek ud (${doneCount}/${total})` : "Tjekliste og tjek ud"}</Link>
              {loc?.checkout_checklist !== false && <p className="pt-muted" style={{ margin: 0 }}>Kryds af undervejs. Alle opgaver skal være besvaret, før du kan tjekke ud.</p>}
            </>
          ) : canCheckIn ? (
            <>
              <h2>Tjek ind</h2>
              <GeoStatus lat={loc?.lat ?? null} lng={loc?.lng ?? null} radius={loc?.radius_m ?? 200} address={addr} required={Boolean(loc?.require_gps)} />
              {loc?.require_gps && <p className="pt-muted" style={{ margin: 0 }}>På dette sted kræves det, at du står ved adressen, når du tjekker ind. Virker GPS ikke, så scan QR-skiltet.</p>}
              <SlideCheckIn jobId={s.id} />
              {s.status === "scheduled" && <OnMyWay jobId={s.id} sentAt={s.on_way_at ?? null} />}
            </>
          ) : anyOpen && !checkedOut && isToday ? (
            <p className="pt-muted">Du er tjekket ind på en anden vagt. <Link href={`/medarbejder/vagt/${anyOpen.job_id}`} className="pt-link">Tjek ud dér først</Link>.</p>
          ) : !isToday && s.status === "scheduled" && t > Date.now() ? (
            <p className="pt-muted">Du kan tjekke ind her på siden på selve dagen.</p>
          ) : null}
          {!checkedIn && <Link href={`/medarbejder/rapport/${s.id}`} className={`field-btn${canCheckIn ? "" : " field-btn-primary"}`}><ClipboardList className="size-5" /> {submitted ? "Se eller ret rapporten" : report ? `Fortsæt tjeklisten (${doneCount}/${total})` : "Se tjeklisten"}</Link>}
          {s.status === "scheduled" && t > Date.now() && <OfferShift jobId={s.id} openId={myOffer?.id} colleagues={swapWith} askedName={askedName} />}
        </section>
      )}
      {!mine && otherOffer && !p.preview && (
        <section className="pt-card pt-warn sd-actions">
          <h2>{askedMe ? `${askerName} spørger: kan du tage vagten?` : "Kan du tage vagten?"}</h2>
          <p className="pt-muted" style={{ margin: 0 }}>{askedMe ? "Du er spurgt direkte. Siger du ja, er vagten din med det samme." : "En kollega har sat vagten til overtagelse."}{otherOffer.reason ? ` Årsag: ${otherOffer.reason}` : ""}</p>
          <TakeOver handoverId={otherOffer.id} />
          {askedMe && <DeclineOffer handoverId={otherOffer.id} />}
        </section>
      )}

      {mine && s.status !== "cancelled" && (
        <details className="pt-card sd-how" open={canCheckIn && !report}>
          <summary><Info className="size-4 inline" /> Sådan gør du – trin for trin</summary>
          <ol>
            <li><strong>Find stedet.</strong> Tryk “Vis vej”. Kode, nøgle og alarm står under “Adgang”.</li>
            <li><strong>Tjek ind ved døren.</strong> Sig ja til placering, og skub knappen til højre. Virker GPS ikke, kan du scanne QR-skiltet på stedet.</li>
            <li><strong>Følg tjeklisten.</strong> Kryds af undervejs. Kan noget ikke laves, så vælg hvorfor.</li>
            <li><strong>Tag billeder.</strong> Er noget i stykker, meget beskidt eller ud over det sædvanlige, så tag et billede – kontoret får besked med det samme.</li>
            <li><strong>Tjek ud.</strong> Tryk “Tjekliste og tjek ud”, når alle opgaver er besvaret. Rapporten sendes samtidig. Lås, og slå alarmen til.</li>
          </ol>
        </details>
      )}

      <div className="pt-pairs">
        <section className="pt-card sd-info">
          <h2><MapPin className="size-4 inline" /> Sted</h2>
          {loc?.name && loc.name !== shiftName(s) && <p className="pt-row"><strong>{loc.name}</strong></p>}
          {addr && <a href={mapsLink(addr)} target="_blank" rel="noreferrer" className="pt-row pt-link"><MapPin className="size-4" /> {addr}</a>}
          {addr && <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer" className="field-btn"><Navigation className="size-5" /> Vis vej</a>}
          {loc?.contact_phone ? <a className="pt-row" href={tel(loc.contact_phone)}><Phone className="size-4" /> {loc.contact_name ?? "Kontakt på stedet"}: {loc.contact_phone}</a> : loc?.contact_name ? <p className="pt-row"><Phone className="size-4" /> Kontakt på stedet: {loc.contact_name}</p> : null}
          {!addr && <p className="pt-muted">Der er ikke skrevet en adresse på vagten. Spørg kontoret.</p>}
        </section>

        <section className="pt-card sd-info">
          <h2><KeyRound className="size-4 inline" /> Adgang</h2>
          {!trusted ? <p className="pt-muted">Kode, nøgle og alarm vises, når du er sat på vagten.</p> : !hasAccess ? <p className="pt-muted">Kontoret har ikke skrevet kode eller adgangsinfo for stedet endnu. <Link href="/medarbejder/beskeder" className="pt-link">Spørg kontoret</Link>.</p> : (
            <dl className="sd-facts">
              <RevealCodes jobId={s.id} hasDoor={Boolean(loc?.door_code)} hasAlarm={Boolean(loc?.alarm_code)} />
              {loc?.key_info && <div><dt><KeyRound className="size-4" /> Nøgle</dt><dd>{loc.key_info}</dd></div>}
              {loc?.parking_info && <div><dt><Car className="size-4" /> Parkering</dt><dd>{loc.parking_info}</dd></div>}
              {loc?.access_notes && <div><dt><Info className="size-4" /> Øvrigt</dt><dd>{loc.access_notes}</dd></div>}
            </dl>
          )}
        </section>
      </div>

      {(s.notes || (trusted && loc?.instructions)) && (
        <section className="pt-card sd-info">
          <h2><AlarmClock className="size-4 inline" /> Instruktioner</h2>
          {s.notes && <><h3 className="sd-sub">Til denne vagt</h3><p className="pt-notes">{s.notes}</p></>}
          {trusted && loc?.instructions && <><h3 className="sd-sub">Sådan gør vi her</h3><p className="pt-notes">{loc.instructions}</p></>}
        </section>
      )}

      {trusted && (Boolean(s.customer_note) || (complaints ?? []).length > 0 || (stock ?? []).length > 0 || last?.note || (lastMissed ?? []).length > 0) && (
        <section className="pt-card pt-warn sd-info">
          <h2><MessageSquareWarning className="size-4 inline" /> Vær opmærksom på</h2>
          {s.customer_note && <div className="sd-heads"><strong>Kundens besked til dette besøg:</strong><p>{s.customer_note}</p></div>}
          {(complaints ?? []).map((c) => (
            <div key={c.id} className="sd-heads">
              <strong>Kunden har skrevet {new Date(c.created_at).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", day: "numeric", month: "short" })}:</strong>
              <p>{c.message}</p>
              <span className="sd-thumbs">{(complaintPhotos ?? []).filter((ph) => ph.feedback_id === c.id && complaintUrls.get(String(ph.path))).map((ph) => <a key={ph.id} href={complaintUrls.get(String(ph.path)) ?? undefined} target="_blank" rel="noreferrer">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={complaintUrls.get(String(ph.path)) ?? undefined} alt="Billede fra kunden" loading="lazy" /></a>)}</span>
            </div>
          ))}
          {(stock ?? []).length > 0 && <p className="pt-row"><PackageOpen className="size-4" /> Mangler på stedet: {(stock ?? []).map((x) => `${(x.product as unknown as { name: string } | null)?.name ?? "?"}${x.status === "low" ? " (snart tom)" : ""}`).join(", ")}</p>}
          {(last?.note || (lastMissed ?? []).length > 0) && (
            <div className="sd-heads">
              <strong>Fra sidste besøg{last?.submitted_at ? ` (${new Date(last.submitted_at).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", day: "numeric", month: "short" })})` : ""}:</strong>
              {last?.note && <p>{last.note}</p>}
              {(lastMissed ?? []).length > 0 && <p>Ikke lavet sidst: {(lastMissed ?? []).map((m) => `${m.label}${m.note ? ` (${m.note})` : ""}`).join(" · ")}</p>}
            </div>
          )}
        </section>
      )}

      <section className="pt-card">
        <h2><ListChecks className="size-4 inline" /> Tjekliste {total > 0 && <small>{report ? `${doneCount}/${total} udført${submitted ? " · rapport sendt" : ""}` : `${total} opgaver`}</small>}</h2>
        {grouped.size > 0 ? (
          <div className="sd-tasks">
            {[...grouped].map(([area, list]) => (
              <div key={area}>
                <h3>{area}</h3>
                <ul className={report ? "sd-ticks" : undefined}>{list.map((l, i) => <li key={i} className={l.done ? "is-done" : l.done === false ? "is-open" : undefined}>{l.label}{l.note ? <small> – {l.note}</small> : null}</li>)}</ul>
              </div>
            ))}
          </div>
        ) : <p className="pt-muted">Der er ikke lavet en fast tjekliste for stedet endnu. Når du åbner rapporten, får du en standardliste.</p>}
        {mine && !p.preview && <Link href={checkedIn ? `/medarbejder/vagt/${s.id}/tjek-ud` : `/medarbejder/rapport/${s.id}`} className="field-btn" style={{ marginTop: 12, textDecoration: "none", color: "inherit" }}><ClipboardList className="size-5" /> {report ? "Kryds af i tjeklisten" : "Start tjeklisten"}</Link>}
      </section>

      {mine && (
        <section className="pt-card">
          <h2><Camera className="size-4 inline" /> Billeder {photos.length > 0 && <small>{photos.length}</small>}</h2>
          <p className="pt-muted" style={{ marginTop: 0 }}>Tag et billede, hvis noget er i stykker, mangler eller er ud over det sædvanlige. Billeder kommer med i rapporten.</p>
          {!p.preview && s.status !== "cancelled" && <PhotoUpload requestTarget={shiftUploadTarget.bind(null, s.id)} register={registerShiftPhoto.bind(null, s.id)} offlineJobId={s.id} label="Tag billede" kinds={[{ value: "issue", label: "Problem" }, { value: "unusual", label: "Usædvanligt" }, { value: "before", label: "Før" }, { value: "after", label: "Efter" }]} />}
          {photos.length > 0 && (
            <div className="field-photos" style={{ marginTop: 12 }}>
              {photos.map((ph) => (
                <figure key={ph.id}>
                  <a href={ph.url!} target="_blank" rel="noreferrer">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={ph.url!} alt={ph.caption ?? photoKindLabels[ph.kind]} loading="lazy" /></a>
                  <figcaption>{photoKindLabels[ph.kind]}{ph.caption ? ` · ${ph.caption}` : ""}</figcaption>
                </figure>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="pt-card">
        <h2><Users className="size-4 inline" /> På vagten</h2>
        <ul className="sd-team">
          {(colleagues ?? []).map((c) => <li key={c.id}><span className="sd-av">{(c.full_name ?? "?").split(" ").map((x: string) => x[0]).slice(0, 2).join("")}</span><span><strong>{c.full_name ?? "Ukendt"}{c.id === p.userId ? " (dig)" : ""}</strong>{c.phone && c.id !== p.userId && <a href={tel(c.phone)}>{c.phone}</a>}</span></li>)}
          {s.employeeIds.length < s.max_staff && <li className="pt-muted">{s.max_staff - s.employeeIds.length} plads{s.max_staff - s.employeeIds.length === 1 ? "" : "er"} ledig</li>}
        </ul>
        <div className="pt-cta">
          <Link href="/medarbejder/beskeder" className="field-btn"><MessageCircle className="size-5" /> Skriv til kontoret</Link>
          <Link href="/medarbejder/mangler" className="field-btn"><PackageOpen className="size-5" /> Mangler noget</Link>
        </div>
      </section>
    </main>
  )
}
