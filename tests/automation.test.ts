import { test } from "node:test"
import assert from "node:assert/strict"
import { billedHours, billLines, dateList, groupBillable, notReady, type BillVisit } from "../lib/billing.ts"
import { suggestStaff, type StaffShift } from "../lib/staffing.ts"
import { repeats } from "../lib/insights.ts"
import { cutoff } from "../lib/backend/retention.ts"

const entry = (a: string, b: string | null, ok = true, br = 0) => ({ check_in_at: `2026-12-${a}:00Z`, check_out_at: b && `2026-12-${b}:00Z`, break_min: br, approved_at: ok ? "x" : null })
const v = (x: Partial<BillVisit>): BillVisit => ({ id: "1", start: "2026-12-03T07:00:00Z", locationId: "L", place: "Kontoret", customerId: "C", unit: "visit", price: 450, from: null, entries: [], ...x })

test("hours: early check-in is free for the customer, breaks and colleagues count", () => {
  assert.equal(billedHours(v({ entries: [entry("03T06:00", "03T09:00")] })), 2)
  assert.equal(billedHours(v({ entries: [entry("03T07:00", "03T09:00", true, 30), entry("03T07:30", "03T09:00")] })), 3)
})
test("only finished and approved visits are invoiced", () => {
  assert.equal(notReady(v({ from: "2026-12-04" })), "before")
  assert.equal(notReady(v({ from: "2026-12-03" })), null)
  assert.equal(notReady(v({ unit: "hour" })), "no-hours")
  assert.equal(notReady(v({ unit: "hour", entries: [entry("03T07:00", "03T09:00", false)] })), "unapproved")
  assert.equal(notReady(v({ unit: "hour", entries: [entry("03T07:00", null)] })), "unapproved")
})
test("one line per location and price, with dates and totals", () => {
  const visits = [v({ id: "a" }), v({ id: "b", start: "2026-12-10T07:00:00Z" }), v({ id: "c", locationId: "M", place: "Lager", unit: "hour", price: 300, entries: [entry("03T07:00", "03T08:30")] })]
  const lines = billLines(visits)
  assert.equal(lines.length, 2); assert.equal(lines[0].quantity, 2); assert.equal(lines[0].description, "Rengøring, Kontoret (3. og 10. dec.)")
  assert.equal(lines[1].quantity, 1.5); assert.equal(lines[1].unit, "timer")
  const [g] = groupBillable([...visits, v({ id: "d", unit: "hour" }), v({ id: "e", from: "2027-01-01" })])
  assert.equal(g.subtotal, 1350); assert.equal(g.visits.length, 3); assert.equal(g.waiting, 1)
  assert.equal(dateList(Array.from({ length: 10 }, (_, i) => `2026-12-${10 + i}T07:00:00Z`)), "10. dec. – 19. dec.")
  assert.equal(dateList(["2026-11-30T07:00:00Z", "2026-12-07T07:00:00Z"]), "30. nov. og 7. dec.")
})

const s = (id: string, day: string, from: string, to: string, x: Partial<StaffShift> = {}): StaffShift => ({ id, start: `2026-12-${day}T${from}:00Z`, end: `2026-12-${day}T${to}:00Z`, locationId: "L", lat: 56.1, lng: 9.1, employeeIds: [], ...x })
const people = ["anna", "bo", "carl", "dorte", "erik"].map((id) => ({ id, name: id, weekHours: id === "dorte" ? 3 : null }))
test("staff: absent and busy people are left out, known people first, rest and hours are flagged", () => {
  const need = s("x", "16", "08:00", "10:00")
  const shifts = [need, s("busy", "16", "09:00", "11:00", { employeeIds: ["bo"] }), s("own", "15", "08:00", "10:00", { employeeIds: ["dorte"] }), s("night", "15", "21:00", "23:30", { employeeIds: ["erik"] }), s("off", "16", "08:00", "10:00", { employeeIds: ["carl"], cancelled: true })]
  const r = suggestStaff(need, people, { shifts, absent: (id) => id === "anna", history: new Map([["carl", new Map([["L", 4]])]]) })
  assert.deepEqual(r.map((x) => x.id), ["carl", "dorte", "erik"])
  assert.match(r[0].reasons.join(), /4 gange/); assert.match(r[1].warnings.join(), /aftalt 3/); assert.match(r[2].warnings.join(), /11 timers hvile/)
})
test("staff: too little time to drive is flagged", () => {
  const need = s("x", "16", "08:00", "10:00")
  const [r] = suggestStaff(need, [people[0]], { shifts: [need, s("far", "16", "10:05", "12:00", { lat: 56.4, employeeIds: ["anna"] })], absent: () => false, history: new Map() })
  assert.match(r.warnings.join(), /kort tid/)
})
test("repeated misses are found per location", () => {
  const row = (label: string, locationId: string | null) => ({ label, locationId, place: "P" })
  const r = repeats([row("Vinduer", "A"), row("vinduer ", "A"), row("Vinduer", "A"), row("Vinduer", "B"), row("Gulv", null), row("Gulv", null), row("Gulv", null)])
  assert.equal(r.length, 1); assert.equal(r[0].count, 3)
})
test("retention never reaches further than the chosen months", () => {
  assert.equal(cutoff(3, new Date("2027-05-31T12:00:00Z")).slice(0, 10), "2027-02-28")
  assert.equal(cutoff(12, new Date("2026-12-23T12:00:00Z")).slice(0, 10), "2025-12-23")
})

test("mail deletion counts first, deletes only when asked, and is off without a period", async () => {
  const { cleanOldData, mailText, oldMail } = await import("../lib/backend/retention.ts")
  assert.equal(mailText({ threads: 0, mails: 0, loose: 0 }), "")
  assert.equal(mailText({ threads: 1, mails: 1, loose: 0 }), "1 samtale (1 mail)")
  assert.equal(mailText({ threads: 3, mails: 0, loose: 2 }), "3 samtaler og 2 løse mails")
  const calls: { p_dry: boolean; p_org: string }[] = []
  const g = globalThis as { testDb?: unknown }
  g.testDb = { rpc: async (_name: string, args: { p_dry: boolean; p_org: string }) => { calls.push(args); return { data: { threads: 2, mails: 5, loose: 0 }, error: null } } }
  try {
    const off = { gps_keep_months: null, stats_keep_months: null }
    assert.deepEqual(await cleanOldData("o", { ...off, mail_keep_months: null }), []); assert.deepEqual(await cleanOldData("o", { ...off, mail_keep_months: 3 }), [])
    assert.equal(calls.length, 0)
    await oldMail("o", 12); assert.equal(calls[0].p_dry, true)
    assert.deepEqual(await cleanOldData("o", { ...off, mail_keep_months: 12 }), ["Gamle mails slettet: 2 samtaler (5 mails)"]); assert.equal(calls[1].p_dry, false)
  } finally { delete g.testDb }
})
