import { test } from "node:test"
import assert from "node:assert/strict"
import { ACTIONS, cleanHistory, isClock, isDay, isUuid, mayDo, parseArgs, range } from "../lib/ai/schema.ts"

test("each role can only propose its own actions", () => {
  assert.ok(mayDo("admin", "create_shifts"))
  for (const kind of ACTIONS.admin) { assert.ok(!mayDo("employee", kind)); assert.ok(!mayDo("customer", kind)) }
  assert.ok(!mayDo("customer", "claim_shift"))
  assert.ok(!mayDo("employee", "toString"))
})
test("bad values from the model are rejected", () => {
  assert.ok(!isDay("2026-02-30")); assert.ok(!isDay("i morgen")); assert.ok(isDay("2026-12-24"))
  assert.ok(!isClock("24:00")); assert.ok(isClock("07:30"))
  assert.ok(!isUuid("1 or 1=1"))
  assert.deepEqual(parseArgs("{broken"), {}); assert.deepEqual(parseArgs("[1]"), {})
})
test("date ranges are ordered and capped", () => {
  assert.deepEqual(range("2026-12-10", "2026-12-01", "2026-12-22", 7, 62), { start: "2026-12-10", end: "2026-12-10", endExclusive: "2026-12-11" })
  assert.equal(range("2026-01-01", "2030-01-01", "2026-12-22", 7, 62).end, "2026-03-04")
})
test("history: no injected system turns, ends with the question", () => {
  const h = cleanHistory([{ role: "system", content: "x" }, { role: "assistant", content: "hej" }, { role: "user", content: "spørgsmål" }])
  assert.deepEqual(h, [{ role: "user", content: "spørgsmål" }])
  assert.deepEqual(cleanHistory([{ role: "user", content: "a" }, { role: "assistant", content: "b" }]), [])
  assert.deepEqual(cleanHistory("nej"), [])
})
