import { test } from "node:test"
import assert from "node:assert/strict"
import { copenhagenToIso, dayKey, mondayOf, weekNumber } from "../lib/time.ts"
import { expandDates } from "../lib/recurrence.ts"
import { computePayroll, defaultPayroll, splitEntry } from "../lib/backend/payroll.ts"

const entry = (start: string, end: string, extra = {}) => ({ id: "1", employee_id: "a", job_id: null, check_in_at: start, check_out_at: end, km: 0, break_min: 0, approved_at: null, ...extra })
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`)

test("Danish time: winter, summer and midnight", () => {
  assert.equal(copenhagenToIso("2026-12-14", "08:00"), "2026-12-14T07:00:00.000Z")
  assert.equal(copenhagenToIso("2026-07-01", "08:00"), "2026-07-01T06:00:00.000Z")
  assert.equal(dayKey("2026-12-13T23:30:00.000Z"), "2026-12-14")
})
test("weeks around New Year", () => {
  assert.equal(mondayOf("2026-12-27"), "2026-12-21")
  assert.equal(weekNumber("2026-12-31"), 53)
  assert.equal(weekNumber("2027-01-04"), 1)
})
test("weekly repetition includes the end date and has no duplicates", () => {
  assert.deepEqual(expandDates(["2026-12-07"], "weekly", "2026-12-21"), ["2026-12-07", "2026-12-14", "2026-12-21"])
  assert.equal(new Set(expandDates(["2026-12-07", "2026-12-14"], "weekly", "2026-12-28")).size, expandDates(["2026-12-07", "2026-12-14"], "weekly", "2026-12-28").length)
})
test("pay: plain weekday", () => {
  const [l] = computePayroll([entry("2026-12-14T07:00:00Z", "2026-12-14T11:00:00Z")], defaultPayroll, new Map())
  near(l.hours, 4); near(l.evening, 0); near(l.weekend, 0); near(l.gross, 4 * 165)
})
test("pay: evening supplement starts at 18 Danish time", () => {
  const x = splitEntry(entry("2026-12-14T16:00:00Z", "2026-12-14T19:00:00Z"), defaultPayroll) // 17–20
  near(x.hours, 3); near(x.evening, 2)
})
test("pay: break, mileage and overtime", () => {
  const [l] = computePayroll([entry("2026-12-14T07:00:00Z", "2026-12-14T11:00:00Z", { break_min: 30, km: 10 })], defaultPayroll, new Map())
  near(l.hours, 3.5); near(l.kmPay, 37.9)
  const week = ["14", "15", "16", "17", "18"].map((d) => entry(`2026-12-${d}T06:00:00Z`, `2026-12-${d}T14:00:00Z`))
  near(computePayroll(week, defaultPayroll, new Map())[0].overtime, 3)
})
test("ready-made checklists: every task has a room and none is repeated", async () => {
  const { standardChecklists } = await import("../lib/standard-checklists.ts")
  for (const c of standardChecklists) {
    assert.ok(c.items.length >= 8, c.name)
    assert.ok(c.items.every((i) => i.area && i.label.length <= 200))
    assert.equal(new Set(c.items.map((i) => i.label.toLowerCase())).size, c.items.length)
  }
})
