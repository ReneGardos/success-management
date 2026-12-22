/** Shared by the check-out screen and the server: when is the checklist good enough to check out? */
export type FinishItem = { id: string; done: boolean; reason: string }
export type FinishPayload = {
  entryId: string
  items: FinishItem[]
  /** Shown to the customer in the report */
  reportNote: string
  /** Only for the office */
  officeNote: string
  breakMin: number
  km: number
  /** Product ids that are missing on site */
  missing: string[]
  /** Set when the employee cannot go through the checklist now */
  skipReason: string
  workDone: boolean
}

export const skipReasons = ["Ikke tid nok", "Lokalet var optaget eller låst", "Manglede midler eller udstyr", "Ikke nødvendigt i dag"] as const
export const colleagueNote = "Udført af kollega"

/** Lines that still need an answer: neither done nor explained, or done without the photo the task requires. */
export function unanswered(rows: { id: string; done: boolean; reason: string; needsPhoto: boolean; hasPhoto: boolean }[]) {
  return rows.filter((r) => (r.done ? r.needsPhoto && !r.hasPhoto && r.reason !== colleagueNote : r.reason.trim().length < 2)).map((r) => r.id)
}
