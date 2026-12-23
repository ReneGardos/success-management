import { createAdminClient } from "@/lib/supabase/admin"
import { loadAttention } from "@/lib/backend/attention"
import { loadShifts, shiftAddress, shiftName, type Shift } from "@/lib/backend/shifts"
import { listStaff } from "@/lib/backend/staff"
import { computePayroll, loadEmployeePay, loadEntries, loadPayrollSettings } from "@/lib/backend/payroll"
import { displayStatus, invoiceStatusLabels, type InvoiceStatus } from "@/lib/backend/invoices"
import { loadInsights } from "@/lib/backend/insights"
import { groupVisits, skippedTasks, summarize } from "@/lib/insights"
import { addDays, copenhagenToIso, dayKey, formatTime, todayLocal } from "@/lib/time"
import { isClock, isDay, isUuid, mayDo, range, str } from "@/lib/ai/schema"
import { addCommand } from "@/lib/address"
import { metres } from "@/lib/geo"
import { FIELD_LABELS, showValue, STATUS_LABELS, suggestChecklist, type FieldKey, type PropertyData } from "@/lib/property"
import { findDuplicates, loadPlaces, nearest } from "@/lib/backend/locations"
import { exactAddress, isId, officialAddress, propertyProfile, searchOfficial } from "@/lib/backend/registers"
import { loadBillable } from "@/lib/backend/billing"
import { dateList } from "@/lib/billing"
import { staffingNeeds } from "@/lib/backend/staffing"
import { standardChecklists } from "@/lib/standard-checklists"
import type { ToolDef } from "@/lib/ai/gateway"
import type { Who } from "@/lib/ai/who"

type Args = Record<string, unknown>
export type Proposal = { id: string; kind: string; summary: string; details: string[] }
type Result = { data: unknown; proposal?: Proposal }

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false })
const s = (description: string) => ({ type: "string", description })
const def = (name: string, description: string, parameters: Record<string, unknown> = obj({})): ToolDef => ({ type: "function", function: { name, description, parameters } })
const DATES = { from: s("Fra dato, yyyy-mm-dd"), to: s("Til og med dato, yyyy-mm-dd") }

const NONE = "00000000-0000-0000-0000-000000000000"
const orNone = (ids: string[]) => (ids.length ? ids : [NONE])
const nameOf = (x: unknown) => (x as { name?: string } | null)?.name ?? null
const round = (n: number) => Math.round(n * 100) / 100
const dkDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("da-DK", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

const shiftRow = (x: Shift, names?: Map<string, string>) => ({
  id: x.id, sted: shiftName(x), adresse: shiftAddress(x) || null,
  dato: x.scheduled_start ? dayKey(x.scheduled_start) : null, start: x.scheduled_start ? formatTime(x.scheduled_start) : null, slut: x.scheduled_end ? formatTime(x.scheduled_end) : null,
  status: x.status, pladser: x.max_staff, ledig: x.is_open,
  ...(names ? { medarbejdere: x.employeeIds.map((id) => ({ id, navn: names.get(id) ?? "Ukendt" })) } : { antal_paa_vagten: x.employeeIds.length }),
})

/** Stores something Jarvis wants to do. It is only carried out after the person has pressed "Godkend". */
async function propose(w: Who, kind: string, payload: Args, summary: string, details: string[] = []): Promise<Result> {
  if (!mayDo(w.area, kind)) return { data: { fejl: "Det må Jarvis ikke her." } }
  const { data, error } = await createAdminClient().from("ai_actions").insert({ org_id: w.org.id, user_id: w.ctx.user.id, actor_id: w.user.id, customer_id: w.actCustomerId ?? null, area: w.area, kind, payload, summary }).select("id").single()
  if (error || !data) return { data: { fejl: "Forslaget kunne ikke gemmes." } }
  return { data: { status: "Venter på brugerens godkendelse. Intet er udført endnu. Brugeren ser et kort med knapperne Godkend og Annullér." }, proposal: { id: String(data.id), kind, summary, details } }
}
const bad = (fejl: string): Result => ({ data: { fejl } })

// ------------------------------------------------------------------ Office

const adminTools: ToolDef[] = [
  def("kraever_handling", "Alt, kontoret bør tage sig af lige nu: glemte check-ud, vagter uden folk eller rapport, kundebeskeder, mangler, manglende opsætning."),
  def("vagter", "Vagter i en periode med sted, tid, status og medarbejdere.", obj(DATES)),
  def("medarbejdere", "Alle medarbejdere med id, rolle og telefon."),
  def("ledige_medarbejdere", "Hvem kan tage en vagt: tjekker andre vagter og godkendt fravær.", obj({ date: s("yyyy-mm-dd"), start: s("HH:MM"), end: s("HH:MM") }, ["date", "start", "end"])),
  def("fravaer", "Fravær og ferieønsker i en periode, også dem der venter på svar.", obj(DATES)),
  def("timer_og_loen", "Arbejdede timer og bruttoløn pr. medarbejder i en periode.", obj(DATES)),
  def("steder", "Alle steder: adresse, kommune, kunde, kontaktperson, ejendomsdata, tjekliste, instruktioner, og hvad der mangler. Koder vises aldrig, kun om de er udfyldt."),
  def("klar_til_fakturering", "Udførte besøg, der ikke er på en faktura endnu, pr. kunde med beløb ekskl. moms."),
  def("forslag_til_bemanding", "Kommende vagter, der mangler folk, og hvem der passer bedst til hver. Ser på fravær, andre vagter, kendskab til stedet, afstand, timer i ugen og hviletid.", obj({ days: { type: "integer", description: "Dage frem, højst 28, normalt 14" } })),
  def("foreslaa_fakturakladde", "Foreslå en fakturakladde ud fra en kundes udførte besøg. Den bliver ikke sendt. Kræver godkendelse.", obj({ customer_id: s("Kundens id fra klar_til_fakturering") }, ["customer_id"])),
  def("find_adresse", "Søg en dansk adresse i det officielle adresseregister. Giver adresser med id.", obj({ text: s("Fx Bredgade 20, Herning") }, ["text"])),
  def("ejendom", "Ejendomsoplysninger om en adresse fra offentlige registre (BBR, Matriklen): areal, bygningstype, etager, byggeår, grund. Hvert felt har status og kilde. Viser også, om stedet findes i forvejen.", obj({ address_id: s("Adressens id fra find_adresse") }, ["address_id"])),
  def("steder_i_naerheden", "Virksomhedens egne steder inden for en afstand i luftlinje fra et sted, en adresse eller kontoret (uden id bruges kontorets adresse).", obj({ location_id: s("Stedets id"), address_id: s("Adressens id fra find_adresse"), km: { type: "number", description: "Højst 200, normalt 10" } })),
  def("steder_taet_paa_hinanden", "Par af virksomhedens steder, der ligger tæt på hinanden i luftlinje.", obj({ km: { type: "number", description: "Højst 50, normalt 2" } })),
  def("foreslaa_nyt_sted", "Foreslå at oprette et nyt sted på en adresse. Oplysninger om ejendommen hentes automatisk. Kræver godkendelse.", obj({ address_id: s("Adressens id fra find_adresse"), name: s("Navn på stedet, hvis brugeren har givet et"), customer_id: s("Kundens id, hvis kendt"), also_if_exists: { type: "boolean", description: "Kun når brugeren har sagt, at stedet skal oprettes, selv om adressen findes i forvejen" } }, ["address_id"])),
  def("kunder", "Find kunder. Tom søgning giver alle.", obj({ search: s("Navn, firma eller email") })),
  def("fakturaer", "Fakturaer med beløb og status.", obj({ status: { type: "string", enum: ["alle", "kladde", "ubetalt", "forfalden", "betalt"] } })),
  def("henvendelser", "Seneste henvendelser, tilbudsønsker, kundefeedback og meldte mangler.", obj({ days: { type: "integer", description: "Antal dage tilbage, højst 90" } })),
  def("tilbud", "Seneste tilbud med status og beløb."),
  def("noegletal", "Målte nøgletal for en periode: besøg gennemført, mødt til tiden, tjekket ind på stedet, opgaver udført, timer mod plan, bedømmelse. Også pr. sted og medarbejder og de opgaver, der oftest springes over.", obj({ days: { type: "integer", description: "Antal dage tilbage, 7 til 90" } })),
  def("foreslaa_kunde_paa_sted", "Foreslå at koble en kunde på et sted, så kunden kan se besøg og rapporter. Kræver godkendelse.", obj({ location_id: s("Stedets id"), customer_id: s("Kundens id") }, ["location_id", "customer_id"])),
  def("foreslaa_vagter", "Foreslå nye vagter på et sted. Kræver brugerens godkendelse.", obj({ location_id: s("Stedets id"), dates: { type: "array", items: { type: "string" }, description: "Datoer yyyy-mm-dd, højst 31" }, start: s("HH:MM"), end: s("HH:MM"), employee_ids: { type: "array", items: { type: "string" } }, notes: s("Instruktion til vagten") }, ["location_id", "dates", "start", "end"])),
  def("foreslaa_bemanding", "Foreslå at sætte en medarbejder på eller tage en af en vagt. Kræver godkendelse.", obj({ shift_id: s("Vagtens id"), employee_id: s("Medarbejderens id"), mode: { type: "string", enum: ["add", "remove"] } }, ["shift_id", "employee_id", "mode"])),
  def("foreslaa_besked", "Skriv et udkast til en besked til én medarbejder eller én kunde i appens chat. Kræver godkendelse.", obj({ to: { type: "string", enum: ["employee", "customer"] }, id: s("Medarbejderens eller kundens id"), message: s("Hele beskeden") }, ["to", "id", "message"])),
  def("foreslaa_fravaerssvar", "Foreslå at godkende eller afvise et fraværsønske. Kræver godkendelse.", obj({ absence_id: s("Fraværets id"), decision: { type: "string", enum: ["approved", "declined"] } }, ["absence_id", "decision"])),
  def("foreslaa_tjekliste", "Foreslå opgaver til et steds tjekliste. Opgaver, der findes, springes over. Kræver godkendelse.", obj({ location_id: s("Stedets id"), tasks: { type: "array", items: obj({ area: s("Fx Køkken, Toilet, Gulve"), label: s("Opgaven, kort") }, ["label"]) } }, ["location_id", "tasks"])),
  def("foreslaa_stedinfo", "Foreslå kontaktperson, telefon, instruktioner, nøgle eller parkering på et sted. Erstatter den nuværende tekst. Aldrig koder. Kræver godkendelse.", obj({ location_id: s("Stedets id"), instructions: s("Sådan gør vi her"), key_info: s("Nøgle"), parking_info: s("Parkering"), contact_name: s("Kontaktperson"), contact_phone: s("Telefon til kontaktpersonen") }, ["location_id"])),
]

async function admin(name: string, a: Args, w: Who): Promise<Result> {
  const db = createAdminClient()
  const org = w.org.id
  const today = todayLocal()
  const staffNames = async () => new Map((await listStaff(org)).staff.map((p) => [p.id, p.name]))
  switch (name) {
    case "kraever_handling": return { data: (await loadAttention(org)).map((x) => ({ vigtighed: x.tone, titel: x.title, detalje: x.sub })) }
    case "vagter": {
      const r = range(a.from, a.to, today, 7, 62)
      const [{ shifts }, names] = await Promise.all([loadShifts(org, copenhagenToIso(r.start, "00:00")!, copenhagenToIso(r.endExclusive, "00:00")!), staffNames()])
      return { data: { fra: r.start, til: r.end, antal: shifts.length, vagter: shifts.slice(0, 80).map((x) => shiftRow(x, names)) } }
    }
    case "medarbejdere": return { data: (await listStaff(org)).staff.map((p) => ({ id: p.id, navn: p.name, rolle: p.role, stilling: p.jobTitle, telefon: p.phone })) }
    case "ledige_medarbejdere": {
      if (!isDay(a.date) || !isClock(a.start) || !isClock(a.end)) return bad("Angiv dato og klokkeslæt.")
      const from = new Date(copenhagenToIso(a.date, a.start)!).getTime()
      let to = new Date(copenhagenToIso(a.date, a.end)!).getTime()
      if (to <= from) to += 86400000
      const [{ staff }, { shifts }, { data: away }] = await Promise.all([
        listStaff(org),
        loadShifts(org, new Date(from - 86400000).toISOString(), new Date(to).toISOString()),
        db.from("employee_absences").select("employee_id").eq("org_id", org).eq("status", "approved").lte("starts_on", a.date).gte("ends_on", a.date),
      ])
      const absent = new Set((away ?? []).map((x) => String(x.employee_id)))
      return { data: staff.map((p) => {
        const clash = shifts.find((x) => x.status !== "cancelled" && x.employeeIds.includes(p.id) && x.scheduled_start && new Date(x.scheduled_start).getTime() < to && (x.scheduled_end ? new Date(x.scheduled_end).getTime() : new Date(x.scheduled_start).getTime() + 3600000) > from)
        return { id: p.id, navn: p.name, ledig: !clash && !absent.has(p.id), grund: absent.has(p.id) ? "fravær" : clash ? `anden vagt: ${shiftName(clash)} ${formatTime(clash.scheduled_start!)}` : null }
      }) }
    }
    case "fravaer": {
      const r = range(a.from, a.to, today, 60, 366)
      const [{ data }, names] = await Promise.all([db.from("employee_absences").select("id, employee_id, kind, starts_on, ends_on, note, status").eq("org_id", org).lte("starts_on", r.end).gte("ends_on", r.start).order("starts_on").limit(200), staffNames()])
      return { data: (data ?? []).map((x) => ({ ...x, navn: names.get(String(x.employee_id)) ?? "Ukendt" })) }
    }
    case "timer_og_loen": {
      const r = range(isDay(a.from) ? a.from : `${today.slice(0, 7)}-01`, isDay(a.to) ? a.to : today, today, 31, 366)
      const [entries, settings, pay, names] = await Promise.all([loadEntries(org, copenhagenToIso(r.start, "00:00")!, copenhagenToIso(r.endExclusive, "00:00")!), loadPayrollSettings(org), loadEmployeePay(org), staffNames()])
      return { data: { fra: r.start, til: r.end, note: "Beregnet efter virksomhedens lønregler. Åbne registreringer er ikke med.", linjer: computePayroll(entries.filter((e) => e.check_out_at), settings, pay).map((l) => ({ navn: names.get(l.employee_id) ?? "Ukendt", timer: round(l.hours), aften: round(l.evening), weekend: round(l.weekend), overtid: round(l.overtime), km: round(l.km), brutto_kr: round(l.gross), pris_for_firmaet_kr: round(l.cost), ikke_godkendte: l.unapproved })) } }
    }
    case "steder": {
      const [{ data: locs }, { data: tasks }] = await Promise.all([
        db.from("locations").select("id, name, address, lat, door_code, alarm_code, key_info, parking_info, access_notes, instructions, contact_name, contact_phone, municipality_name, building_type, building_area_m2, land_area_m2, floors, building_year, customer:customers(name, company)").eq("org_id", org).eq("active", true).order("name").limit(200),
        db.from("location_tasks").select("location_id, label, area").eq("org_id", org).eq("active", true).order("position").limit(3000),
      ])
      return { data: (locs ?? []).map((l) => ({ id: l.id, navn: l.name, adresse: l.address, kunde: (l.customer as unknown as { company: string | null; name: string | null } | null)?.company ?? nameOf(l.customer), kontaktperson: l.contact_name, kontakttelefon: l.contact_phone, kommune: l.municipality_name, bygningstype: l.building_type, bygningsareal_m2: l.building_area_m2, grundareal_m2: l.land_area_m2, etager: l.floors, opfoert: l.building_year, gps_sat: l.lat !== null, doerkode_udfyldt: Boolean(l.door_code), alarm_udfyldt: Boolean(l.alarm_code), noegle: l.key_info, parkering: l.parking_info, instruktioner: l.instructions, tjekliste: (tasks ?? []).filter((t) => t.location_id === l.id).slice(0, 60).map((t) => `${t.area ? `${t.area}: ` : ""}${t.label}`) })) }
    }
    case "klar_til_fakturering": return { data: (await loadBillable(org)).map((g) => ({ customer_id: g.customerId, kunde: g.customer, besoeg: g.visits.length, datoer: dateList(g.visits.map((v) => v.start)), beloeb_ekskl_moms: g.subtotal, venter_paa_godkendte_timer: g.waiting, har_ogsaa_fast_aftale: g.fixed })) }
    case "forslag_til_bemanding": return { data: (await staffingNeeds(org, Math.min(28, Math.max(1, Math.round(Number(a.days)) || 14)))).slice(0, 25).map((n) => ({ shift_id: n.id, sted: n.name, dato: dayKey(n.start), start: formatTime(n.start), mangler: n.missing, forslag: n.suggestions.slice(0, 3).map((x) => ({ employee_id: x.id, navn: x.name, fordi: x.reasons, obs: x.warnings })) })) }
    case "foreslaa_fakturakladde": {
      const g = (await loadBillable(org)).find((x) => x.customerId === a.customer_id && x.visits.length)
      if (!g) return bad("Kunden har ingen besøg klar til fakturering.")
      return propose(w, "draft_invoice", { customer_id: g.customerId }, `Lav fakturakladde til ${g.customer}`, [`${g.visits.length} besøg: ${dateList(g.visits.map((v) => v.start))}`, `${g.subtotal.toLocaleString("da-DK", { minimumFractionDigits: 2 })} kr. ekskl. moms`, ...(g.fixed ? ["Kunden har også en fast aftale. Tjek, at besøgene ikke er med i den."] : []), "Fakturaen sendes ikke. Du tjekker og sender den selv."])
    }
    case "find_adresse": {
      const r = await searchOfficial(str(a.text, 200))
      if (r.problem) return bad(r.problem)
      return { data: { adresser: r.hits.map((h) => ({ address_id: h.id, adresse: h.label })), ...(r.exact ? { passer_praecist: r.exact.id } : {}), ...(r.townMissed ? { note: "Ingen i den by, brugeren nævnte. Spørg, om det er en af disse." } : {}), ...(r.streets.length && !r.hits.length ? { note: "Husnummer mangler.", veje: r.streets } : {}) } }
    }
    case "ejendom": {
      const address = isId(a.address_id) ? await officialAddress(a.address_id) : null
      if (!address) return bad("Adressen kunne ikke hentes.")
      const [p, places] = await Promise.all([propertyProfile(address), loadPlaces(org)])
      return { data: { adresse: address.label, oplysninger: facts(p.property), bemaerkninger: p.problems, findes_i_forvejen: findDuplicates(places, address).map((x) => ({ id: x.id, navn: x.name })), naermeste_steder: nearest(places, address, 25000).slice(0, 5).map((x) => ({ navn: x.name, afstand: metres(x.metres) })) } }
    }
    case "steder_i_naerheden": {
      const km = Math.min(200, Math.max(0.1, Number(a.km) || 10))
      const places = await loadPlaces(org, true)
      let from: { lat: number; lng: number } | null = null, name = ""
      if (isUuid(a.location_id)) {
        const l = places.find((x) => x.id === a.location_id)
        if (!l) return bad("Stedet findes ikke.")
        if (l.lat === null || l.lng === null) return bad("Stedet har ingen position på kortet endnu.")
        from = { lat: l.lat, lng: l.lng }; name = l.name
      } else {
        const x = isId(a.address_id) ? await officialAddress(a.address_id) : w.org.address ? await exactAddress(w.org.address) : null
        if (!x) return bad("Ukendt udgangspunkt. Spørg, hvilket sted eller hvilken adresse der skal måles fra.")
        from = x; name = x.label
      }
      return { data: { maalt_fra: name, km, note: "Afstand i luftlinje.", steder: nearest(places, from, km * 1000, isUuid(a.location_id) ? a.location_id : undefined).slice(0, 60).map((x) => ({ id: x.id, navn: x.name, adresse: x.address, afstand: metres(x.metres) })), uden_position: places.filter((x) => x.lat === null).map((x) => x.name) } }
    }
    case "steder_taet_paa_hinanden": {
      const km = Math.min(50, Math.max(0.05, Number(a.km) || 2))
      const places = await loadPlaces(org, true)
      const pairs = places.flatMap((x, i) => (x.lat === null || x.lng === null ? [] : nearest(places.slice(i + 1), { lat: x.lat, lng: x.lng }, km * 1000).map((y) => ({ a: x.name, b: y.name, m: y.metres }))))
      return { data: { km, par: pairs.sort((x, y) => x.m - y.m).slice(0, 60).map((x) => ({ sted: x.a, andet_sted: x.b, afstand: metres(x.m) })), uden_position: places.filter((x) => x.lat === null).map((x) => x.name) } }
    }
    case "foreslaa_nyt_sted": return proposePlace(w, a)
    case "kunder": {
      const q = str(a.search, 80).replace(/[%,()*\\]/g, " ").trim()
      let query = db.from("customers").select("id, name, company, contact_name, email, phone, address, status, monthly_value, notes").eq("org_id", org).order("name").limit(40)
      if (q) query = query.or(`name.ilike.%${q}%,company.ilike.%${q}%,email.ilike.%${q}%`)
      return { data: (await query).data ?? [] }
    }
    case "fakturaer": {
      const { data } = await db.from("invoices").select("id, invoice_number, status, title, recipient_company, recipient_name, issue_date, due_date, total, paid_at, credit_of").eq("org_id", org).order("issue_date", { ascending: false }).limit(200)
      const want = str(a.status, 20)
      const rows = (data ?? []).map((i) => ({ st: displayStatus({ status: i.status as InvoiceStatus, due_date: i.due_date as string | null } as Parameters<typeof displayStatus>[0]) as string, i }))
        .filter(({ st }) => !want || want === "alle" || (want === "kladde" && st === "draft") || (want === "ubetalt" && (st === "sent" || st === "overdue")) || (want === "forfalden" && st === "overdue") || (want === "betalt" && st === "paid"))
      return { data: { antal: rows.length, sum_kr: round(rows.reduce((t, { i }) => t + Number(i.total ?? 0), 0)), fakturaer: rows.slice(0, 50).map(({ st, i }) => ({ nr: i.invoice_number, kunde: i.recipient_company || i.recipient_name, titel: i.title, dato: i.issue_date, forfald: i.due_date, total_kr: Number(i.total), status: invoiceStatusLabels[st] ?? st })) } }
    }
    case "henvendelser": {
      const days = Math.min(90, Math.max(1, Number(a.days) || 30))
      const since = new Date(Date.now() - days * 86400000).toISOString()
      const [{ data: req }, { data: fb }, { data: sup }] = await Promise.all([
        db.from("contact_requests").select("name, company, email, phone, service, message, status, source, created_at").eq("org_id", org).gte("created_at", since).order("created_at", { ascending: false }).limit(30),
        db.from("customer_feedback").select("author_name, message, status, created_at, location:locations(name)").eq("org_id", org).gte("created_at", since).order("created_at", { ascending: false }).limit(30),
        db.from("supply_requests").select("message, urgent, status, created_at, location:locations(name)").eq("org_id", org).gte("created_at", since).order("created_at", { ascending: false }).limit(30),
      ])
      return { data: { henvendelser: (req ?? []).map((x) => ({ ...x, message: str(x.message, 600) })), kundefeedback: (fb ?? []).map((x) => ({ ...x, message: str(x.message, 600), location: nameOf(x.location) })), mangler: (sup ?? []).map((x) => ({ ...x, location: nameOf(x.location) })) } }
    }
    case "tilbud": {
      const { data } = await db.from("quotes").select("quote_number, status, title, recipient_company, recipient_name, total, billing, sent_at, viewed_at, valid_until").eq("org_id", org).order("created_at", { ascending: false }).limit(40)
      return { data: data ?? [] }
    }
    case "noegletal": {
      const days = Math.min(90, Math.max(7, Math.round(Number(a.days)) || 30))
      const from = copenhagenToIso(addDays(today, -(days - 1)), "00:00")!
      const [{ visits, items }, names] = await Promise.all([loadInsights(org, from), staffNames()])
      const pick = (x: ReturnType<typeof summarize>) => ({ besoeg: x.visits, uden_check_in: x.missed, til_tiden_pct: x.onTime, paa_stedet_pct: x.gpsOk, opgaver_udfoert_pct: x.tasks, med_rapport_pct: x.reports, timer: round(x.actualH), planlagt_timer: round(x.plannedH), bedoemmelse_af_5: x.rating === null ? null : round(x.rating), glemte_check_ud: x.autoClosed })
      return { data: {
        dage: days, note: "null betyder, at der ikke er data nok. Til tiden er højst 5 min efter start.", samlet: pick(summarize(visits)),
        steder: [...groupVisits(visits, (v) => [v.locationId ?? "none"])].slice(0, 30).map(([, v]) => ({ sted: v[0].place, ...pick(summarize(v)) })),
        medarbejdere: [...groupVisits(visits, (v) => v.employees)].slice(0, 30).map(([id, v]) => ({ navn: names.get(id) ?? "Tidligere medarbejder", ...pick(summarize(v)) })),
        oftest_sprunget_over: skippedTasks(items).slice(0, 8).map((x) => ({ opgave: x.label, ikke_udfoert: x.missed, ud_af: x.total, aarsag: x.why })),
      } }
    }
    case "foreslaa_kunde_paa_sted": {
      if (!isUuid(a.location_id) || !isUuid(a.customer_id)) return bad("Ugyldigt id.")
      const [{ data: loc }, { data: c }] = await Promise.all([
        db.from("locations").select("name, customer_id").eq("org_id", org).eq("id", a.location_id).maybeSingle(),
        db.from("customers").select("name, company").eq("org_id", org).eq("id", a.customer_id).maybeSingle(),
      ])
      if (!loc || !c) return bad("Stedet eller kunden findes ikke.")
      if (loc.customer_id === a.customer_id) return bad("Kunden er allerede koblet på stedet.")
      return propose(w, "link_customer", { location_id: a.location_id, customer_id: a.customer_id }, `Kobl ${c.company || c.name} på ${loc.name}`, ["Kunden kan derefter se stedets besøg og rapporter i kundedelen.", ...(loc.customer_id ? ["Erstatter den kunde, der er koblet på nu."] : [])])
    }
    case "foreslaa_vagter": {
      const dates = [...new Set(Array.isArray(a.dates) ? a.dates.filter(isDay) : [])].sort().slice(0, 31)
      if (!isUuid(a.location_id) || !dates.length || !isClock(a.start) || !isClock(a.end)) return bad("Mangler sted, gyldige datoer eller klokkeslæt.")
      if (dates[0] < today) return bad("Datoen ligger i fortiden.")
      const { data: loc } = await db.from("locations").select("name").eq("org_id", org).eq("id", a.location_id).maybeSingle()
      if (!loc) return bad("Stedet findes ikke.")
      const names = await staffNames()
      const emps = (Array.isArray(a.employee_ids) ? a.employee_ids : []).filter((x): x is string => isUuid(x) && names.has(x)).slice(0, 10)
      const notes = str(a.notes, 1000)
      return propose(w, "create_shifts", { location_id: a.location_id, dates, start: a.start, end: a.end, employees: emps, notes }, `Opret ${dates.length === 1 ? "en vagt" : `${dates.length} vagter`} på ${loc.name} kl. ${a.start}–${a.end}`, [dates.map(dkDay).join(", "), emps.length ? `Medarbejdere: ${emps.map((e) => names.get(e)).join(", ")}` : "Ingen medarbejder – vagten bliver ledig", ...(notes ? [`Instruktion: ${notes}`] : [])])
    }
    case "foreslaa_bemanding": {
      if (!isUuid(a.shift_id) || !isUuid(a.employee_id)) return bad("Ugyldigt id.")
      const mode = a.mode === "remove" ? "remove" : "add"
      const [{ data: job }, names] = await Promise.all([db.from("jobs").select("id, title, scheduled_start, location:locations(name)").eq("org_id", org).eq("id", a.shift_id).maybeSingle(), staffNames()])
      if (!job || !names.has(a.employee_id)) return bad("Vagten eller medarbejderen findes ikke.")
      const when = job.scheduled_start ? `${dkDay(dayKey(job.scheduled_start))} kl. ${formatTime(job.scheduled_start)}` : ""
      return propose(w, "set_staff", { id: a.shift_id, employee_id: a.employee_id, mode }, `${mode === "add" ? "Sæt" : "Tag"} ${names.get(a.employee_id)} ${mode === "add" ? "på" : "af"} vagten ${nameOf(job.location) ?? job.title ?? ""}`, [when, "Medarbejderen får besked."])
    }
    case "foreslaa_besked": {
      const message = str(a.message, 3000)
      if (!isUuid(a.id) || message.length < 2) return bad("Mangler modtager eller besked.")
      let to = ""
      if (a.to === "customer") {
        const { data: c } = await db.from("customers").select("name, company").eq("org_id", org).eq("id", a.id).maybeSingle()
        to = c?.company || c?.name || ""
      } else to = (await staffNames()).get(a.id) ?? ""
      if (!to) return bad("Modtageren findes ikke.")
      return propose(w, "send_message", { to: a.to === "customer" ? "customer" : "employee", id: a.id, message }, `Send besked til ${to}`, [message])
    }
    case "foreslaa_fravaerssvar": {
      if (!isUuid(a.absence_id)) return bad("Ugyldigt id.")
      const { data: x } = await db.from("employee_absences").select("employee_id, kind, starts_on, ends_on, status").eq("org_id", org).eq("id", a.absence_id).maybeSingle()
      if (!x) return bad("Fraværet findes ikke.")
      if (x.status !== "pending") return bad("Ønsket er allerede besvaret.")
      const status = a.decision === "declined" ? "declined" : "approved"
      return propose(w, "decide_absence", { id: a.absence_id, status }, `${status === "approved" ? "Godkend" : "Afvis"} fravær for ${(await staffNames()).get(String(x.employee_id)) ?? "medarbejderen"}`, [`${dkDay(x.starts_on)} – ${dkDay(x.ends_on)}`, "Medarbejderen får besked."])
    }
    case "foreslaa_tjekliste": {
      if (!isUuid(a.location_id)) return bad("Ugyldigt id.")
      const { data: loc } = await db.from("locations").select("name").eq("org_id", org).eq("id", a.location_id).maybeSingle()
      if (!loc) return bad("Stedet findes ikke.")
      const tasks = (Array.isArray(a.tasks) ? a.tasks : []).map((t) => ({ label: str((t as Args)?.label, 200), area: str((t as Args)?.area, 60) || null })).filter((t) => t.label).slice(0, 60)
      if (!tasks.length) return bad("Ingen opgaver.")
      return propose(w, "add_checklist", { location_id: a.location_id, tasks }, `Læg ${tasks.length} opgaver på tjeklisten for ${loc.name}`, tasks.map((t) => `${t.area ? `${t.area}: ` : ""}${t.label}`))
    }
    case "foreslaa_stedinfo": {
      if (!isUuid(a.location_id)) return bad("Ugyldigt id.")
      const { data: loc } = await db.from("locations").select("name").eq("org_id", org).eq("id", a.location_id).maybeSingle()
      if (!loc) return bad("Stedet findes ikke.")
      const labels = { instructions: "Sådan gør vi her", key_info: "Nøgle", parking_info: "Parkering", contact_name: "Kontaktperson", contact_phone: "Telefon" } as const
      const fields: Record<string, string> = {}
      for (const k of Object.keys(labels) as (keyof typeof labels)[]) { const v = str(a[k], k === "instructions" ? 4000 : 500); if (v) fields[k] = v }
      if (!Object.keys(fields).length) return bad("Ingen tekst.")
      return propose(w, "update_location", { location_id: a.location_id, fields }, `Opdatér oplysninger for ${loc.name}`, Object.entries(fields).map(([k, v]) => `${labels[k as keyof typeof labels]}: ${v}`))
    }
  }
  return bad("Ukendt værktøj.")
}

const facts = (p: PropertyData) => (Object.keys(FIELD_LABELS) as FieldKey[]).filter((k) => p[k]).map((k) => { const f = p[k]!; return { felt: FIELD_LABELS[k], vaerdi: f.value === null ? null : showValue(k, f), status: STATUS_LABELS[f.status], kilde: f.source, note: f.note } })

/** A new location at an official address. The card shows what was found; the facts are fetched again when it is approved. */
async function proposePlace(w: Who, a: Args): Promise<Result> {
  const address = isId(a.address_id) ? await officialAddress(a.address_id) : null
  if (!address) return bad("Adressen kunne ikke hentes. Slå den op med find_adresse først.")
  const places = await loadPlaces(w.org.id)
  const twins = findDuplicates(places, address)
  if (twins.length && a.also_if_exists !== true) return { data: { fejl: "Der findes allerede et sted på adressen.", steder: twins.map((x) => ({ id: x.id, navn: x.name, aktivt: x.active })) } }
  const { data: c } = isUuid(a.customer_id) ? await createAdminClient().from("customers").select("id, name, company").eq("org_id", w.org.id).eq("id", a.customer_id).maybeSingle() : { data: null }
  if (a.customer_id && !c) return bad("Kunden findes ikke.")
  const { property } = await propertyProfile(address)
  const customer = c ? c.company || c.name : null
  const name = str(a.name, 160) || customer || `${address.street} ${address.number}`
  const list = standardChecklists.find((x) => x.key === suggestChecklist(property.building_type?.value))
  const known = facts(property).filter((f) => f.vaerdi !== null)
  return propose(w, "create_location", { address_id: address.id, name, customer_id: c?.id ?? null, checklist: list?.key ?? null, allow_duplicate: twins.length > 0 }, `Opret stedet ${name}`, [
    address.label, ...(customer ? [`Kunde: ${customer}`] : []), ...known.map((f) => `${f.felt}: ${f.vaerdi} (${f.status.toLowerCase()}, ${f.kilde})`), ...(list ? [`Tjekliste: ${list.name} (${list.items.length} opgaver)`] : []),
  ])
}

/** "Tilføj Danmarksgade 31, 7430 Ikast" without the language model. Null when the text is something else. */
export async function proposeFromText(text: string, w: Who): Promise<{ text: string; proposal?: Proposal } | null> {
  const query = addCommand(text)
  if (!query || w.area !== "admin") return null
  const r = await searchOfficial(query)
  if (r.problem) return { text: r.problem }
  if (!r.exact) return { text: r.hits.length ? `Hvilken adresse mener du? Skriv “tilføj” og hele adressen.\n${r.hits.slice(0, 6).map((h) => `- ${h.label}`).join("\n")}` : `Jeg fandt ikke ${query}. Skriv vejnavn, husnummer, postnummer og by.` }
  const p = await proposePlace(w, { address_id: r.exact.id })
  if (p.proposal) return { text: `Jeg fandt ${r.exact.label}. Tjek oplysningerne, og godkend.`, proposal: p.proposal }
  const d = p.data as { fejl?: string; steder?: { navn: string }[] }
  return { text: `${d.fejl ?? "Det lykkedes ikke."}${d.steder ? ` ${d.steder.map((x) => x.navn).join(", ")}.` : ""}` }
}

// ------------------------------------------------------------------ Employee: only their own data, never pay or codes

const employeeTools: ToolDef[] = [
  def("mine_vagter", "Medarbejderens egne vagter i en periode.", obj(DATES)),
  def("vagt_detaljer", "Instruktioner, nøgle, parkering, tjekliste, kundens besked og kollegaer på en af medarbejderens egne vagter. Koder vises aldrig her.", obj({ shift_id: s("Vagtens id") }, ["shift_id"])),
  def("ledige_vagter", "Ledige vagter de næste 60 dage."),
  def("mine_timer", "Medarbejderens egne registrerede timer (ikke løn).", obj(DATES)),
  def("mit_fravaer", "Medarbejderens eget fravær og ønsker."),
  def("foreslaa_besked_til_kontoret", "Udkast til en besked til kontoret. Kræver godkendelse.", obj({ message: s("Hele beskeden") }, ["message"])),
  def("foreslaa_fravaer", "Meld fravær eller ønsk ferie. Kræver godkendelse.", obj({ kind: { type: "string", enum: ["vacation", "sick", "child_sick", "other"] }, from: DATES.from, to: DATES.to, note: s("Bemærkning") }, ["kind", "from"])),
  def("foreslaa_mangel", "Meld, at noget mangler. Kræver godkendelse.", obj({ message: s("Hvad mangler, og hvor"), location_id: s("Stedets id, hvis kendt"), urgent: { type: "boolean" } }, ["message"])),
  def("foreslaa_tag_vagt", "Tag en ledig vagt. Kræver godkendelse.", obj({ shift_id: s("Vagtens id") }, ["shift_id"])),
]

async function employee(name: string, a: Args, w: Who): Promise<Result> {
  const db = createAdminClient()
  const org = w.org.id
  const me = w.user.id
  const today = todayLocal()
  const mineIds = async () => ((await db.from("job_assignments").select("job_id").eq("org_id", org).eq("employee_id", me).limit(5000)).data ?? []).map((x) => String(x.job_id))
  switch (name) {
    case "mine_vagter": {
      const r = range(a.from, a.to, today, 14, 92)
      const { shifts } = await loadShifts(org, copenhagenToIso(r.start, "00:00")!, copenhagenToIso(r.endExclusive, "00:00")!, { onlyIds: await mineIds() })
      return { data: { fra: r.start, til: r.end, vagter: shifts.slice(0, 60).map((x) => ({ ...shiftRow(x), sted_id: x.location_id })) } }
    }
    case "vagt_detaljer": {
      if (!isUuid(a.shift_id) || !(await mineIds()).includes(a.shift_id)) return bad("Du er ikke på den vagt.")
      const { data: j } = await db.from("jobs").select("id, title, notes, customer_note, scheduled_start, scheduled_end, status, location_id, location:locations(name, address, contact_name, contact_phone, access_notes, key_info, parking_info, instructions, door_code, alarm_code)").eq("org_id", org).eq("id", a.shift_id).maybeSingle()
      if (!j) return bad("Vagten findes ikke.")
      const l = j.location as unknown as Record<string, string | null> | null
      const [{ data: tasks }, { data: crew }] = await Promise.all([
        j.location_id ? db.from("location_tasks").select("label, area").eq("org_id", org).eq("location_id", j.location_id).eq("active", true).order("position").limit(80) : Promise.resolve({ data: [] as { label: string; area: string | null }[] }),
        db.from("job_assignments").select("employee_id").eq("org_id", org).eq("job_id", a.shift_id),
      ])
      const { data: people } = await db.from("profiles").select("full_name").in("id", orNone((crew ?? []).map((c) => String(c.employee_id))))
      return { data: { sted: l?.name ?? j.title, adresse: l?.address, start: j.scheduled_start && `${dayKey(j.scheduled_start)} ${formatTime(j.scheduled_start)}`, slut: j.scheduled_end && formatTime(j.scheduled_end), status: j.status, instruks_til_vagten: j.notes, saadan_goer_vi_her: l?.instructions, kundens_besked: j.customer_note, noegle: l?.key_info, parkering: l?.parking_info, adgang: l?.access_notes, kontakt: [l?.contact_name, l?.contact_phone].filter(Boolean).join(" "), koder: l?.door_code || l?.alarm_code ? "Tryk 'Vis kode' på vagten i appen" : "Ingen kode er skrevet ind – spørg kontoret", tjekliste: (tasks ?? []).map((t) => `${t.area ? `${t.area}: ` : ""}${t.label}`), paa_vagten: (people ?? []).map((p) => p.full_name) } }
    }
    case "ledige_vagter": {
      const { shifts } = await loadShifts(org, new Date().toISOString(), new Date(Date.now() + 60 * 86400000).toISOString(), { onlyOpen: true })
      return { data: shifts.filter((x) => !x.employeeIds.includes(me) && x.employeeIds.length < x.max_staff).slice(0, 40).map((x) => shiftRow(x)) }
    }
    case "mine_timer": {
      const r = range(isDay(a.from) ? a.from : `${today.slice(0, 7)}-01`, isDay(a.to) ? a.to : today, today, 31, 366)
      const { data } = await db.from("time_entries").select("check_in_at, check_out_at, break_min, km, approved_at, job:jobs(title, location:locations(name))").eq("org_id", org).eq("employee_id", me).gte("check_in_at", copenhagenToIso(r.start, "00:00")!).lt("check_in_at", copenhagenToIso(r.endExclusive, "00:00")!).order("check_in_at").limit(400)
      const rows = (data ?? []).map((e) => { const j = e.job as unknown as { title: string | null; location: { name: string } | null } | null; return { dato: dayKey(e.check_in_at), sted: j?.location?.name ?? j?.title, ind: formatTime(e.check_in_at), ud: e.check_out_at ? formatTime(e.check_out_at) : null, timer: e.check_out_at ? round(Math.max(0, (new Date(e.check_out_at).getTime() - new Date(e.check_in_at).getTime()) / 3600000 - Number(e.break_min ?? 0) / 60)) : null, km: Number(e.km ?? 0), godkendt: Boolean(e.approved_at) } })
      return { data: { fra: r.start, til: r.end, timer_i_alt: round(rows.reduce((t, x) => t + (x.timer ?? 0), 0)), registreringer: rows.slice(-60) } }
    }
    case "mit_fravaer": return { data: (await db.from("employee_absences").select("kind, starts_on, ends_on, status, note").eq("org_id", org).eq("employee_id", me).order("starts_on", { ascending: false }).limit(30)).data ?? [] }
    case "foreslaa_besked_til_kontoret": { const message = str(a.message, 3000); return message.length < 2 ? bad("Beskeden er tom.") : propose(w, "message_office", { message }, "Send besked til kontoret", [message]) }
    case "foreslaa_fravaer": {
      const kinds: Record<string, string> = { vacation: "ferie/fri", sick: "sygdom", child_sick: "barns sygedag", other: "andet fravær" }
      const kind = str(a.kind, 20)
      if (!(kind in kinds) || !isDay(a.from)) return bad("Mangler type eller dato.")
      const to = isDay(a.to) && a.to >= a.from ? a.to : a.from
      return propose(w, "request_absence", { kind, starts_on: a.from, ends_on: to, note: str(a.note, 1000) }, `Meld ${kinds[kind]}`, [a.from === to ? dkDay(a.from) : `${dkDay(a.from)} – ${dkDay(to)}`, ...(str(a.note) ? [str(a.note)] : [])])
    }
    case "foreslaa_mangel": {
      const message = str(a.message, 1000)
      if (message.length < 2) return bad("Skriv hvad der mangler.")
      let loc: string | null = null
      if (isUuid(a.location_id)) { const { data } = await db.from("locations").select("name").eq("org_id", org).eq("id", a.location_id).maybeSingle(); loc = data?.name ?? null }
      return propose(w, "request_supply", { message, location_id: loc ? a.location_id : "", urgent: a.urgent === true }, `Meld en mangel${loc ? ` på ${loc}` : ""}`, [message, ...(a.urgent === true ? ["Haster"] : [])])
    }
    case "foreslaa_tag_vagt": {
      if (!isUuid(a.shift_id)) return bad("Ugyldigt id.")
      const { data: j } = await db.from("jobs").select("title, scheduled_start, is_open, location:locations(name)").eq("org_id", org).eq("id", a.shift_id).maybeSingle()
      if (!j?.is_open || !j.scheduled_start || new Date(j.scheduled_start).getTime() < Date.now()) return bad("Vagten er ikke ledig.")
      return propose(w, "claim_shift", { id: a.shift_id }, `Tag vagten ${nameOf(j.location) ?? j.title ?? ""}`, [`${dkDay(dayKey(j.scheduled_start))} kl. ${formatTime(j.scheduled_start)}`])
    }
  }
  return bad("Ukendt værktøj.")
}

// ------------------------------------------------------------------ Customer: only their own locations, reports and invoices

const customerTools: ToolDef[] = [
  def("mine_besoeg", "Kundens besøg i en periode.", obj(DATES)),
  def("mine_rapporter", "Kundens seneste rengøringsrapporter."),
  def("mine_fakturaer", "Kundens fakturaer."),
  def("ydelser", "Ydelser, kunden kan bestille ekstra."),
  def("foreslaa_besked_til_kontoret", "Udkast til en besked til kontoret, også til bestillinger og ønsker om at flytte et besøg. Kræver godkendelse.", obj({ message: s("Hele beskeden") }, ["message"])),
  def("foreslaa_besked_til_besoeg", "Besked til rengøringen på et bestemt kommende besøg. Kræver godkendelse.", obj({ visit_id: s("Besøgets id"), message: s("Beskeden") }, ["visit_id", "message"])),
]

async function customer(name: string, a: Args, w: Who): Promise<Result> {
  const db = createAdminClient()
  const org = w.org.id
  const today = todayLocal()
  const locs = async () => ((await db.from("locations").select("id").eq("org_id", org).in("customer_id", orNone(w.customerIds))).data ?? []).map((l) => String(l.id))
  switch (name) {
    case "mine_besoeg": {
      const r = range(a.from, a.to, today, 30, 120)
      const { data } = await db.from("jobs").select("id, title, scheduled_start, scheduled_end, status, customer_note, on_way_at, location:locations(name)").eq("org_id", org).in("location_id", orNone(await locs())).gte("scheduled_start", copenhagenToIso(r.start, "00:00")!).lt("scheduled_start", copenhagenToIso(r.endExclusive, "00:00")!).order("scheduled_start").limit(60)
      return { data: (data ?? []).map((j) => ({ id: j.id, sted: nameOf(j.location) ?? j.title, dato: j.scheduled_start && dayKey(j.scheduled_start), start: j.scheduled_start && formatTime(j.scheduled_start), slut: j.scheduled_end && formatTime(j.scheduled_end), status: j.status, paa_vej: Boolean(j.on_way_at), jeres_besked: j.customer_note })) }
    }
    case "mine_rapporter": {
      const { data } = await db.from("cleaning_reports").select("id, submitted_at, note, customer_rating, location:locations(name)").eq("org_id", org).in("location_id", orNone(await locs())).eq("status", "submitted").eq("customer_visible", true).order("submitted_at", { ascending: false }).limit(10)
      const { data: items } = await db.from("cleaning_report_items").select("report_id, label, done, note").eq("org_id", org).in("report_id", orNone((data ?? []).map((x) => String(x.id)))).limit(1000)
      return { data: (data ?? []).map((x) => { const it = (items ?? []).filter((i) => i.report_id === x.id); return { dato: x.submitted_at && dayKey(x.submitted_at), sted: nameOf(x.location), bemaerkning: x.note, jeres_stjerner: x.customer_rating, udfoert: it.filter((i) => i.done).length, i_alt: it.length, ikke_udfoert: it.filter((i) => !i.done).map((i) => `${i.label}${i.note ? ` (${i.note})` : ""}`) } }) }
    }
    case "mine_fakturaer": {
      const { data } = await db.from("invoices").select("invoice_number, status, title, issue_date, due_date, total").eq("org_id", org).in("customer_id", orNone(w.customerIds)).neq("status", "draft").neq("status", "void").order("issue_date", { ascending: false }).limit(40)
      return { data: data ?? [] }
    }
    case "ydelser": return { data: (await db.from("services").select("name, description, price_from, unit").eq("org_id", org).eq("published", true).order("position").limit(60)).data ?? [] }
    case "foreslaa_besked_til_kontoret": { const message = str(a.message, 3000); return message.length < 2 ? bad("Beskeden er tom.") : propose(w, "message_office", { message }, "Send besked til kontoret", [message]) }
    case "foreslaa_besked_til_besoeg": {
      const message = str(a.message, 600)
      if (!isUuid(a.visit_id) || message.length < 2) return bad("Mangler besøg eller besked.")
      const { data: j } = await db.from("jobs").select("scheduled_start, location_id, status, location:locations(name)").eq("org_id", org).eq("id", a.visit_id).maybeSingle()
      if (!j?.scheduled_start || !(await locs()).includes(String(j.location_id)) || j.status !== "scheduled") return bad("Besøget findes ikke eller er i gang.")
      return propose(w, "visit_note", { job_id: a.visit_id, message }, `Besked til besøget ${dkDay(dayKey(j.scheduled_start))}`, [message, "Erstatter en tidligere besked til samme besøg."])
    }
  }
  return bad("Ukendt værktøj.")
}

export const toolsFor = (w: Pick<Who, "area">) => (w.area === "admin" ? adminTools : w.area === "employee" ? employeeTools : customerTools)
export async function runTool(name: string, args: Args, w: Who): Promise<Result> {
  if (!toolsFor(w).some((t) => t.function.name === name)) return bad("Ukendt værktøj.")
  return w.area === "admin" ? admin(name, args, w) : w.area === "employee" ? employee(name, args, w) : customer(name, args, w)
}

/** What the person sees while Jarvis looks something up. */
export const stepLabels: Record<string, string> = {
  kraever_handling: "Tjekker, hvad der kræver handling", vagter: "Slår vagter op", medarbejdere: "Finder medarbejdere", ledige_medarbejdere: "Ser, hvem der er ledig", fravaer: "Tjekker fravær", timer_og_loen: "Regner timer og løn", steder: "Slår steder op", klar_til_fakturering: "Finder besøg uden faktura", forslag_til_bemanding: "Finder folk til vagterne", find_adresse: "Søger i adresseregisteret", ejendom: "Henter ejendomsoplysninger", steder_i_naerheden: "Måler afstande", steder_taet_paa_hinanden: "Måler afstande", kunder: "Finder kunder", fakturaer: "Gennemgår fakturaer", noegletal: "Regner nøgletal", henvendelser: "Læser henvendelser", tilbud: "Gennemgår tilbud",
  mine_vagter: "Slår dine vagter op", vagt_detaljer: "Læser om vagten", ledige_vagter: "Finder ledige vagter", mine_timer: "Tæller dine timer", mit_fravaer: "Tjekker dit fravær", mine_besoeg: "Slår jeres besøg op", mine_rapporter: "Læser rapporter", mine_fakturaer: "Finder jeres fakturaer", ydelser: "Finder ydelser",
}
