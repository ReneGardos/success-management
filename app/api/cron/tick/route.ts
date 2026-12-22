import { NextResponse } from "next/server"
import { createHash, timingSafeEqual } from "node:crypto"
import { createAdminClient } from "@/lib/supabase/admin"
import { sweepMissedStarts, sweepOpenEntries } from "@/lib/backend/attendance"
import { AiError, MODEL_FAST, MODEL_SMART, pingModel } from "@/lib/ai/gateway"
import { selfTest } from "@/lib/ai/selftest"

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
  // ?ai=1: checks that Jarvis can reach the language models (one tiny request per model, no company data).
  if (new URL(request.url).searchParams.get("ai") === "1") {
    const probe = await Promise.all([MODEL_SMART, MODEL_FAST].map(async (m) => {
      try {
        const r = await pingModel(m)
        return { model: m, ok: true, tool: r.toolCalls[0]?.function.name ?? null, input: r.input, output: r.output, cost: r.cost }
      } catch (e) { return { model: m, ok: false, status: e instanceof AiError ? e.status : 0, detail: e instanceof Error ? e.message.slice(0, 300) : "?" } }
    }))
    return NextResponse.json({ ok: probe.every((x) => x.ok), probe })
  }
  const { data: orgs } = await db.from("organizations").select("id, name").eq("active", true)
  // ?ai=2: runs every read-only lookup Jarvis has, and reports only whether it worked. Nothing is changed and no data is returned.
  if (new URL(request.url).searchParams.get("ai") === "2") return NextResponse.json({ ok: true, lookups: await selfTest((orgs ?? []).map((o) => String(o.id))) })
  const result = { reminded: 0, escalated: 0, closed: 0, nudged: 0, missed: 0 }
  for (const org of orgs ?? []) {
    const r = await sweepOpenEntries({ id: String(org.id), name: String(org.name) }).catch(() => null)
    if (r) { result.reminded += r.reminded; result.escalated += r.escalated; result.closed += r.closed }
    const m = await sweepMissedStarts({ id: String(org.id), name: String(org.name) }).catch(() => null)
    if (m) { result.nudged += m.nudged; result.missed += m.missed }
  }
  return NextResponse.json({ ok: true, ...result })
}
