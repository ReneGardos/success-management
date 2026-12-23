import { createAdminClient } from "@/lib/supabase/admin"

export type TrafficRow = { label: string; value: number }
export type Traffic = { views: number; visitors: number; previous_visitors: number; today_visitors: number; days: Record<string, { views: number; visitors: number }>; paths: TrafficRow[]; sources: { host: string | null; utm: string | null; value: number }[]; cities: TrafficRow[]; devices: TrafficRow[]; failed?: boolean }
const none: Traffic = { views: 0, visitors: 0, previous_visitors: 0, today_visitors: 0, days: {}, paths: [], sources: [], cities: [], devices: [] }

/** Website visits for a period, added up in the database instead of being fetched row by row. */
export async function loadTraffic(orgId: string, days: number, siteId: string | null = null): Promise<Traffic> {
  const { data, error } = await createAdminClient().rpc("traffic_summary", { p_org: orgId, p_days: days, p_site: siteId })
  if (error) console.error("[traffic]", error.message)
  return data ? (data as Traffic) : { ...none, failed: true }
}

export function sourceName(host: string | null, utm: string | null) {
  if (utm) return utm
  if (!host) return "Direkte / ukendt"
  const known: [RegExp, string][] = [[/google\./, "Google"], [/bing\./, "Bing"], [/facebook|fb\./, "Facebook"], [/instagram/, "Instagram"], [/linkedin|lnkd/, "LinkedIn"]]
  return known.find(([r]) => r.test(host))?.[1] ?? host
}
export function topSourcesOf(t: Traffic, limit: number): TrafficRow[] {
  const m = new Map<string, number>()
  for (const s of t.sources) { const k = sourceName(s.host, s.utm); m.set(k, (m.get(k) ?? 0) + Number(s.value)) }
  return [...m].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, limit)
}
