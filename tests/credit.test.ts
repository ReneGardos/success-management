import { test } from "node:test"
import assert from "node:assert/strict"
import { creditLines, fullyCredited } from "../lib/billing.ts"

test("a credit note takes everything back, also a discount", () => {
  const lines = [{ description: "Rengøring", quantity: 4, unit: "gang", unit_price: 500 }, { description: "Rabat", quantity: 1, unit: "stk", unit_price: -200 }, { description: "Tekst", quantity: 1, unit: "stk", unit_price: 0 }]
  const back = creditLines(lines)
  assert.deepEqual(back.map((l) => l.unit_price), [-500, 200, 0])
  const sum = (x: typeof lines) => x.reduce((t, l) => t + l.quantity * l.unit_price, 0)
  assert.equal(sum(lines) + sum(back), 0)
})
test("visits may only be invoiced again when the whole amount is credited", () => {
  assert.equal(fullyCredited(1250, []), false)
  assert.equal(fullyCredited(1250, [-1000]), false)
  assert.equal(fullyCredited(1250, [-1000, -250]), true)
  assert.equal(fullyCredited(0.3, [-0.1, -0.2]), true)
  assert.equal(fullyCredited(0, []), false)
})
