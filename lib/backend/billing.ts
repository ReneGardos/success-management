import { createAdminClient } from "@/lib/supabase/admin"
import { billLines, groupBillable, notReady, type BillEntry, type BillGroup, type BillUnit, type BillVisit } from "@/lib/billing"
import { addDaysIso, invoiceTotals } from "@/lib/backend/invoices"
import type { Org } from "@/lib/org"
import { todayLocal } from "@/lib/time"

type Row = { id: string; scheduled_start: string; location: { id: string; name: string; customer_id: string | null; billing_unit: BillUnit | null; billing_price: number | string | null; billing_from: string | null } | null; entries: BillEntry[] | null }
/** Typed as a plain string: the row type is given by `Row`, and the client library gives up on inferring it. */
const COLUMNS: string = "id, scheduled_start, location:locations!inner(id, name, customer_id, billing_unit, billing_price, billing_from), entries:time_entries(check_in_at, check_out_at, break_min, approved_at)"
const toVisit = (r: Row): BillVisit | null => (r.location?.customer_id && r.location.billing_unit && r.location.billing_price !== null
  ? { id: r.id, start: r.scheduled_start, locationId: r.location.id, place: r.location.name, customerId: r.location.customer_id, unit: r.location.billing_unit, price: Number(r.location.billing_price), from: r.location.billing_from, entries: r.entries ?? [] } : null)

async function open(orgId: string, customerId?: string): Promise<BillVisit[]> {
  const db = createAdminClient()
  const out: BillVisit[] = []
  for (let page = 0; page < 10; page++) {
    // One plain chain: the client library's types cannot follow a query that is built in steps.
    const res = await db.from("jobs").select(COLUMNS).eq("org_id", orgId).eq("status", "completed").is("invoice_id", null)
      .filter("location.billing_unit", "not.is", null).filter("location.customer_id", customerId ? "eq" : "not.is", customerId ?? null)
      .order("scheduled_start").order("id").range(page * 500, page * 500 + 499)
    const { data, error } = res as { data: unknown[] | null; error: { message: string } | null }
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as Row[]).map(toVisit).filter((v): v is BillVisit => v !== null))
    if ((data ?? []).length < 500) break
  }
  return out
}

export type Billable = BillGroup & { customer: string; /** The customer also has an accepted monthly agreement: easy to bill twice. */ fixed: boolean }
export async function loadBillable(orgId: string): Promise<Billable[]> {
  const groups = groupBillable(await open(orgId))
  if (!groups.length) return []
  const db = createAdminClient()
  const ids = groups.map((g) => g.customerId)
  const [{ data: customers }, { data: fixed }] = await Promise.all([
    db.from("customers").select("id, name, company").eq("org_id", orgId).in("id", ids),
    db.from("quotes").select("customer_id").eq("org_id", orgId).eq("status", "accepted").neq("billing", "one_time").in("customer_id", ids),
  ])
  const name = new Map<string, string>((customers ?? []).map((c) => [String(c.id), String(c.company || c.name)]))
  const agreed = new Set((fixed ?? []).map((q) => String(q.customer_id)))
  return groups.map((g) => ({ ...g, customer: name.get(g.customerId) ?? "Ukendt kunde", fixed: agreed.has(g.customerId) }))
}

/** Creates a draft from the customer's completed visits. Nothing is sent: the office checks the draft first. */
export async function draftFromVisits(org: Org, userId: string, customerId: string): Promise<{ ok: true; id: string; visits: number } | { ok: false; message: string }> {
  const db = createAdminClient()
  const { data: c } = await db.from("customers").select("id, name, company, contact_name, email, address, cvr").eq("org_id", org.id).eq("id", customerId).maybeSingle()
  if (!c) return { ok: false, message: "Kunden findes ikke." }
  const ready = (await open(org.id, customerId)).filter((v) => notReady(v) === null)
  if (!ready.length) return { ok: false, message: "Der er ingen besøg klar til fakturering." }
  const today = todayLocal()
  const { data: inv, error } = await db.from("invoices").insert({
    org_id: org.id, status: "draft", issue_date: today, delivery_date: today, due_date: addDaysIso(today, org.payment_terms_days ?? 8), vat_rate: 25, subtotal: 0, vat_amount: 0, total: 0, created_by: userId,
    customer_id: c.id, title: "Rengøring", reference: "Udførte besøg", recipient_company: c.company || c.name, recipient_name: c.contact_name || (c.company ? c.name : null), recipient_email: c.email, recipient_address: c.address, recipient_cvr: c.cvr,
  }).select("id").single()
  if (error || !inv) return { ok: false, message: "Kladden blev ikke oprettet. Prøv igen." }
  const undo = async (message: string) => { await db.from("invoices").delete().eq("org_id", org.id).eq("id", inv.id).eq("status", "draft"); return { ok: false as const, message } }
  // Claim first and only bill what was claimed: two people pressing at once can never bill the same visit twice.
  const mine: BillVisit[] = []
  for (let i = 0; i < ready.length; i += 100) {
    const { data: got, error: claim } = await db.from("jobs").update({ invoice_id: inv.id }).eq("org_id", org.id).eq("status", "completed").is("invoice_id", null).in("id", ready.slice(i, i + 100).map((v) => v.id)).select("id")
    if (claim) return undo("Besøgene kunne ikke sættes på fakturaen. Prøv igen.")
    const ids = new Set((got ?? []).map((j) => String(j.id)))
    mine.push(...ready.filter((v) => ids.has(v.id)))
  }
  if (!mine.length) return undo("Besøgene er allerede sat på en anden faktura.")
  const lines = billLines(mine)
  const { subtotal, vat, total } = invoiceTotals(lines, 25)
  const { error: lineError } = await db.from("invoice_lines").insert(lines.map((l) => ({ ...l, org_id: org.id, invoice_id: inv.id })))
  if (lineError) return undo("Linjerne blev ikke gemt. Prøv igen.")
  const last = mine.map((v) => v.start).sort().at(-1)!
  const { error: sum } = await db.from("invoices").update({ subtotal, vat_amount: vat, total, delivery_date: new Date(last).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" }) }).eq("org_id", org.id).eq("id", inv.id)
  if (sum) return undo("Beløbet blev ikke gemt. Prøv igen.")
  return { ok: true, id: String(inv.id), visits: mine.length }
}

/** Visits on an invoice, and the totals of the credit notes that have been sent for it. */
export async function creditState(orgId: string, invoiceId: string) {
  const db = createAdminClient()
  const [{ data: inv }, { count }, { data: notes }] = await Promise.all([
    db.from("invoices").select("status, credit_of, total").eq("org_id", orgId).eq("id", invoiceId).maybeSingle(),
    db.from("jobs").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("invoice_id", invoiceId),
    db.from("invoices").select("id, total, status").eq("org_id", orgId).eq("credit_of", invoiceId),
  ])
  return { inv, visits: count ?? 0, noteId: notes?.[0]?.id as string | undefined, notes: (notes ?? []).filter((n) => n.status !== "draft").map((n) => Number(n.total)) }
}
