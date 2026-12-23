import { revalidatePath } from "next/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { threadFor } from "@/lib/backend/chat"
import { mayDo, str } from "@/lib/ai/schema"
import type { Who } from "@/lib/ai/who"
import { draftFromVisits } from "@/lib/backend/billing"
import { createFromAddress } from "@/lib/backend/locations"
import { createShifts, setShiftStaff } from "@/app/admin/vagtplan/actions"
import { decideAbsence } from "@/app/admin/fravaer/actions"
import { sendChat } from "@/app/beskeder/actions"
import { requestAbsence } from "@/app/medarbejder/fravaer/actions"
import { requestSupply } from "@/app/medarbejder/rapport/actions"
import { claimShift } from "@/app/medarbejder/actions"
import { saveVisitNote } from "@/app/kunde/actions"

type P = Record<string, unknown>
type Done = { ok: boolean; message: string }

const form = (fields: Record<string, unknown>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach((x) => f.append(k, String(x)))
    else if (v !== undefined && v !== null) f.set(k, String(v))
  }
  return f
}

/**
 * Runs one of the app's own form actions, so Jarvis goes through exactly the same checks and notifications as a person.
 * Those actions finish with a redirect; the address tells whether it went well (`marker`) or not (`fejl`).
 */
async function viaForm(action: (f: FormData) => Promise<unknown>, f: FormData, marker: string, okText: string): Promise<Done> {
  try {
    await action(f)
  } catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw e
    const query = new URLSearchParams((digest.split(";").slice(2).join(";").split("?")[1] ?? "").split(/[#;]/)[0])
    if (query.get("fejl")) return { ok: false, message: query.get("fejl")! }
    if (query.has(marker)) return { ok: true, message: okText }
  }
  return { ok: false, message: "Det lykkedes ikke. Prøv selv på siden." }
}

/** Carries out an approved action as the person who approved it. */
export async function execute(kind: string, p: P, w: Who): Promise<Done> {
  if (!mayDo(w.area, kind)) return { ok: false, message: "Ikke tilladt." }
  const db = createAdminClient()
  switch (kind) {
    case "create_shifts": {
      const employees = (p.employees as string[]) ?? []
      const n = ((p.dates as string[]) ?? []).length
      return viaForm(createShifts, form({ dates: p.dates, start: p.start, end: p.end, location_id: p.location_id, employees, notes: p.notes, max_staff: Math.max(1, employees.length), is_open: employees.length ? "" : "on", back: "/admin/vagtplan" }), "oprettet", n === 1 ? "Vagten er oprettet." : `${n} vagter er oprettet.`)
    }
    case "set_staff": return viaForm(setShiftStaff, form({ id: p.id, employee_id: p.employee_id, mode: p.mode, back: "/admin/vagtplan" }), "tildelt", p.mode === "remove" ? "Medarbejderen er taget af vagten." : "Medarbejderen er sat på vagten.")
    case "send_message": {
      const kindOf = p.to === "customer" ? "customer" : "employee"
      const { data: owned } = kindOf === "customer"
        ? await db.from("customers").select("id").eq("org_id", w.org.id).eq("id", String(p.id)).maybeSingle()
        : await db.from("memberships").select("user_id").eq("org_id", w.org.id).eq("user_id", String(p.id)).neq("role", "customer").maybeSingle()
      const thread = owned ? await threadFor(w.org.id, kindOf, String(p.id)) : null
      if (!thread) return { ok: false, message: "Modtageren findes ikke." }
      const r = await sendChat(thread.id, form({ body: p.message }))
      return { ok: r.ok, message: r.ok ? "Beskeden er sendt." : r.message ?? "Beskeden blev ikke sendt." }
    }
    case "message_office": {
      const thread = w.area === "employee" ? await threadFor(w.org.id, "employee", w.user.id) : w.customerIds[0] ? await threadFor(w.org.id, "customer", w.customerIds[0]) : null
      if (!thread) return { ok: false, message: "Samtalen med kontoret findes ikke." }
      const r = await sendChat(thread.id, form({ body: p.message }))
      return { ok: r.ok, message: r.ok ? "Beskeden er sendt til kontoret." : r.message ?? "Beskeden blev ikke sendt." }
    }
    case "decide_absence": {
      await decideAbsence(form({ id: p.id, status: p.status }))
      const { data } = await db.from("employee_absences").select("status").eq("org_id", w.org.id).eq("id", String(p.id)).maybeSingle()
      return data?.status === p.status ? { ok: true, message: p.status === "approved" ? "Fraværet er godkendt." : "Fraværet er afvist." } : { ok: false, message: "Fraværet blev ikke ændret." }
    }
    case "add_checklist": {
      const { data: loc } = await db.from("locations").select("id").eq("org_id", w.org.id).eq("id", String(p.location_id)).maybeSingle()
      if (!loc) return { ok: false, message: "Stedet findes ikke." }
      const { data: existing } = await db.from("location_tasks").select("label").eq("org_id", w.org.id).eq("location_id", loc.id)
      const have = new Set((existing ?? []).map((t) => String(t.label).toLowerCase()))
      const fresh = ((p.tasks as { label: string; area: string | null }[]) ?? []).filter((t) => !have.has(t.label.toLowerCase()))
      if (!fresh.length) return { ok: true, message: "Alle opgaverne stod der allerede." }
      const { error } = await db.from("location_tasks").insert(fresh.map((t, i) => ({ org_id: w.org.id, location_id: loc.id, label: str(t.label, 200), area: t.area ? str(t.area, 60) : null, position: have.size + i })))
      revalidatePath("/admin/steder", "layout")
      return error ? { ok: false, message: "Opgaverne blev ikke gemt." } : { ok: true, message: `${fresh.length} opgaver er lagt på tjeklisten.` }
    }
    case "update_location": {
      const f = (p.fields as Record<string, string>) ?? {}
      const update: Record<string, string> = {}
      for (const k of ["instructions", "key_info", "parking_info", "contact_name", "contact_phone"]) if (f[k]) update[k] = str(f[k], k === "instructions" ? 4000 : 500)
      const { data, error } = await db.from("locations").update({ ...update, updated_at: new Date().toISOString() }).eq("org_id", w.org.id).eq("id", String(p.location_id)).select("id")
      revalidatePath("/admin/steder", "layout")
      return error || !data?.length ? { ok: false, message: "Stedet blev ikke opdateret." } : { ok: true, message: "Stedet er opdateret." }
    }
    case "draft_invoice": {
      const r = await draftFromVisits(w.org, w.user.id, String(p.customer_id))
      if (r.ok) revalidatePath("/admin", "layout")
      return r.ok ? { ok: true, message: `Kladden er oprettet med ${r.visits} besøg. Tjek og send den under Fakturaer.` } : { ok: false, message: r.message }
    }
    case "create_location": {
      const r = await createFromAddress(w.org.id, { addressId: String(p.address_id), name: str(p.name, 160), customerId: p.customer_id ? String(p.customer_id) : null, checklist: str(p.checklist, 20) || null, allowDuplicate: p.allow_duplicate === true })
      if (r.ok) revalidatePath("/admin", "layout")
      return r.ok ? { ok: true, message: `${r.name} er oprettet.${r.tasks ? ` ${r.tasks} opgaver er lagt på tjeklisten.` : ""}` } : { ok: false, message: r.message }
    }
    case "link_customer": {
      const [{ data: loc }, { data: c }] = await Promise.all([
        db.from("locations").select("id").eq("org_id", w.org.id).eq("id", String(p.location_id)).maybeSingle(),
        db.from("customers").select("id").eq("org_id", w.org.id).eq("id", String(p.customer_id)).maybeSingle(),
      ])
      if (!loc || !c) return { ok: false, message: "Stedet eller kunden findes ikke." }
      const { error } = await db.from("locations").update({ customer_id: c.id, updated_at: new Date().toISOString() }).eq("org_id", w.org.id).eq("id", loc.id)
      revalidatePath("/admin", "layout")
      return error ? { ok: false, message: "Kunden blev ikke koblet på." } : { ok: true, message: "Kunden er koblet på stedet." }
    }
    case "request_absence": return viaForm(requestAbsence, form(p), "fravaer", "Fraværet er meldt til kontoret.")
    case "request_supply": return viaForm(requestSupply, form({ message: p.message, location_id: p.location_id, urgent: p.urgent ? "on" : "" }), "mangler", "Kontoret har fået besked.")
    case "claim_shift": return claimShift(String(p.id))
    case "visit_note": return viaForm(saveVisitNote, form({ job_id: p.job_id, customer_note: p.message, back: "/kunde/besoeg" }), "besked", "Beskeden vises for rengøringen på besøget.")
  }
  return { ok: false, message: "Ukendt handling." }
}
