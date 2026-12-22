import { NextResponse } from "next/server"
import { createHash, timingSafeEqual } from "node:crypto"
import { createAdminClient } from "@/lib/supabase/admin"
import { sweepMissedStarts, sweepOpenEntries } from "@/lib/backend/attendance"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * Frequent tick (every 15 min from the database scheduler): forgotten check-outs and shifts nobody has checked in on.
 * Auth: Bearer CRON_SECRET, or a token whose SHA-256 is stored in cron_tokens.
 */
export async function GET(request: Request) {
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "")
  if (!got) return NextResponse.json({ ok: false }, { status: 401 })
  const db = createAdminClient()
  let ok = Boolean(process.env.CRON_SECRET) && same(got, process.env.CRON_SECRET!)
  if (!ok) {
    const { data } = await db.from("cron_tokens").select("token_hash").limit(5)
    const hash = createHash("sha256").update(got).digest("hex")
    ok = (data ?? []).some((r) => same(String(r.token_hash), hash))
  }
  if (!ok) return NextResponse.json({ ok: false }, { status: 401 })
  const { data: orgs } = await db.from("organizations").select("id, name").eq("active", true)
  const result = { reminded: 0, escalated: 0, closed: 0, nudged: 0, missed: 0 }
  for (const org of orgs ?? []) {
    const r = await sweepOpenEntries({ id: String(org.id), name: String(org.name) }).catch(() => null)
    if (r) { result.reminded += r.reminded; result.escalated += r.escalated; result.closed += r.closed }
    const m = await sweepMissedStarts({ id: String(org.id), name: String(org.name) }).catch(() => null)
    if (m) { result.nudged += m.nudged; result.missed += m.missed }
  }
  return NextResponse.json({ ok: true, ...result })
}
