import { createAdminClient } from "@/lib/supabase/admin"

/** Months back from now. The day is capped, so 31 May minus 3 months is the end of February. */
export function cutoff(months: number, now = new Date()) {
  const d = new Date(now)
  const day = d.getUTCDate()
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - months)
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()))
  return d.toISOString()
}

export const MAIL_MONTHS = [6, 12, 24, 36, 60]
export type MailCount = { threads: number; mails: number; loose: number }
/** "3 samtaler (8 mails) og 2 løse mails". Empty when there is nothing. */
export function mailText(c: MailCount) {
  const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`
  return [c.threads ? `${n(c.threads, "samtale", "samtaler")}${c.mails ? ` (${n(c.mails, "mail", "mails")})` : ""}` : "", c.loose ? n(c.loose, "løs mail", "løse mails") : ""].filter(Boolean).join(" og ")
}
/** The same database rule counts and deletes. Counting is the default: deleting must be asked for. */
export async function oldMail(orgId: string, months: number, remove = false): Promise<MailCount> {
  const { data, error } = await createAdminClient().rpc("clean_old_mail", { p_org: orgId, p_before: cutoff(months), p_dry: !remove })
  if (error || !data) throw new Error(error?.message ?? "tomt svar")
  return data as MailCount
}
/** What each choice would delete today. Null when it cannot be counted. */
export async function mailPreview(orgId: string): Promise<Map<number, MailCount> | null> {
  try { return new Map(await Promise.all(MAIL_MONTHS.map(async (m) => [m, await oldMail(orgId, m)] as const))) } catch (e) { console.error("[retention] mail preview", e instanceof Error ? e.message : "?"); return null }
}

/** Removes exact positions and visit statistics and mails older than the company has chosen. Times, distance and "on site" are kept, since pay and key figures build on them. */
export async function cleanOldData(orgId: string, s: { gps_keep_months: number | null; stats_keep_months: number | null; mail_keep_months?: number | null }) {
  const db = createAdminClient()
  const done: string[] = []
  if (s.gps_keep_months && s.gps_keep_months >= 3) {
    const { count, error } = await db.from("time_entries").update({ check_in_lat: null, check_in_lng: null, check_out_lat: null, check_out_lng: null }, { count: "exact" })
      .eq("org_id", orgId).lt("check_in_at", cutoff(s.gps_keep_months)).not("check_out_at", "is", null).or("check_in_lat.not.is.null,check_out_lat.not.is.null")
    if (error) throw new Error(`Gamle GPS-positioner blev ikke slettet: ${error.message}`)
    if (count) done.push(`GPS-positioner slettet på ${count} gamle registreringer`)
  }
  if (s.stats_keep_months && s.stats_keep_months >= 3) {
    const { count, error } = await db.from("page_views").delete({ count: "exact" }).eq("org_id", orgId).lt("created_at", cutoff(s.stats_keep_months))
    if (error) throw new Error(`Gammel besøgsstatistik blev ikke slettet: ${error.message}`)
    if (count) done.push(`${count} gamle sidevisninger slettet`)
  }
  if (s.mail_keep_months && s.mail_keep_months >= 6) {
    const c = await oldMail(orgId, s.mail_keep_months, true).catch((e) => { throw new Error(`Gamle mails blev ikke slettet: ${e instanceof Error ? e.message : "?"}`) })
    const text = mailText(c)
    if (text) done.push(`Gamle mails slettet: ${text}`)
  }
  return done
}
