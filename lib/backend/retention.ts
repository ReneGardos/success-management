import { createAdminClient } from "@/lib/supabase/admin"

/** Months back from now. The day is capped, so 31 May minus 3 months is the end of February. */
export function cutoff(months: number, now = new Date()) {
  const d = new Date(now)
  const day = d.getUTCDate()
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - months)
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()))
  return d.toISOString()
}

/** Removes exact positions and visit statistics older than the company has chosen. Times, distance and "on site" are kept, since pay and key figures build on them. */
export async function cleanOldData(orgId: string, s: { gps_keep_months: number | null; stats_keep_months: number | null }) {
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
  return done
}
