import { test } from "node:test"
import assert from "node:assert/strict"
import { buildDay, dayList, stateOf, urgentText, type DayShift } from "../lib/day-board.ts"
import { missingOn } from "../lib/location-status.ts"
import { luminance, menuColor } from "../lib/brand.ts"

const s = (id: string, a: string, b: string | null, x: Partial<DayShift> = {}): DayShift => ({ id, place: id, start: `2026-12-23T${a}:00Z`, end: b && (b.length > 5 ? b : `2026-12-23T${b}:00Z`), status: "scheduled", maxStaff: 1, employeeIds: ["m"], ...x })
const now = new Date("2026-12-23T07:53:00Z").getTime() // 08.53 in Denmark
const names = new Map([["m", "Mikkel"], ["c", "Cecilie"]])
const e = (job_id: string, out: string | null, employee_id = "m") => ({ job_id, employee_id, check_in_at: "2026-12-23T06:00:00Z", check_out_at: out })

test("state: in, done, late, on the way", () => {
  assert.equal(stateOf(s("a", "07:30", "10:00"), undefined, now).kind, "late")
  assert.equal(stateOf(s("a", "07:50", "10:00"), undefined, now).kind, "plan") // 3 min is not late
  assert.equal(stateOf(s("a", "07:30", "10:00"), e("a", null), now).kind, "in")
  assert.deepEqual(stateOf(s("a", "05:00", "07:00"), e("a", "2026-12-23T07:14:00Z"), now), { kind: "done", state: "Færdig 08.14" })
  assert.equal(stateOf(s("a", "05:00", "07:00", { status: "completed" }), undefined, now).kind, "done")
  assert.equal(stateOf(s("a", "09:00", "10:00", { onWay: true }), undefined, now).state, "På vej")
})
test("timeline: Danish time, now line, missing people last, cancelled left out", () => {
  const b = buildDay([s("open", "13:00", "16:00", { employeeIds: [] }), s("a", "07:30", "10:00"), s("x", "08:00", "09:00", { status: "cancelled" })], [], names, "2026-12-23", now)
  assert.equal(b.total, 2); assert.equal(b.missing, 1)
  assert.deepEqual(b.rows.map((r) => r.name), ["Mikkel", "Mangler folk"])
  assert.equal(b.rows[0].blocks[0].left, 20.83) // 08.30 on 06–18
  assert.equal(b.rows[0].blocks[0].time, "08.30–11.00")
  assert.equal(b.now?.label, "08.53"); assert.ok(Math.abs(b.now!.left - 24) < 0.2)
  assert.deepEqual(b.ticks.map((t) => t.label), ["06", "08", "10", "12", "14", "16"])
})
test("night shift is cut at midnight, overlapping shifts get their own lane", () => {
  const b = buildDay([s("nat", "21:00", "2026-12-24T03:00:00Z", { employeeIds: [] }), s("nat2", "21:30", "22:30", { employeeIds: [] })], [], names, "2026-12-23", now)
  const r = b.rows[0]
  assert.equal(r.lanes, 2); assert.deepEqual(r.blocks.map((x) => x.lane), [0, 1])
  assert.ok(Math.abs(r.blocks[0].left + r.blocks[0].width - 100) < 0.02)
})
test("phone list: one line per shift with the most important state", () => {
  const b = buildDay([s("a", "07:00", "10:00", { employeeIds: ["m", "c"], maxStaff: 2 })], [e("a", null, "c")], names, "2026-12-23", now)
  assert.deepEqual(dayList(b), [{ id: "a", time: "08.00–11.00", place: "a", people: ["Mikkel", "Cecilie"], kind: "late", state: "Ikke mødt" }])
})
test("headline and readable menu colour for every company", () => {
  assert.equal(urgentText(0), "Intet haster."); assert.equal(urgentText(2), "To ting haster."); assert.equal(urgentText(9), "9 ting haster.")
  assert.equal(menuColor("#102D46"), "#102D46")
  for (const c of ["#FFE100", "#FFFFFF", "#22AAFF", "rød"]) assert.ok(1.05 / (luminance(menuColor(c)) + 0.05) >= 7, c)
})

test("location status: what is missing before staff can work there", () => {
  const l = { customer_id: "c", lat: 56, door_code: null, key_info: "boks", access_notes: null, boundary: [[1, 2]] }
  assert.deepEqual(missingOn(l, true), [])
  assert.deepEqual(missingOn({ ...l, customer_id: null, key_info: null, boundary: null }, false), ["kunde", "grund på kortet", "adgang", "tjekliste"])
  assert.deepEqual(missingOn({ ...l, lat: null, boundary: null }, true), ["position"])
})
