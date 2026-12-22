import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { execute } from "@/lib/ai/execute"
import { isUuid } from "@/lib/ai/schema"
import { aiOn, loadAiSettings, whoAsks, type Who } from "@/lib/ai/who"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/** "Godkend" or "Annullér" on one of Jarvis' proposals. Only the person it was made for, within one hour, and only once. */
export async function POST(request: Request) {
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ ok: false, message: "Ugyldig forespørgsel." }, { status: 415 })
  const body = (await request.json().catch(() => null)) as { id?: unknown; area?: unknown; approve?: unknown } | null
  let w: Who
  try { w = await whoAsks(body?.area) } catch (e) { return NextResponse.json({ ok: false, message: e instanceof Error ? e.message : "Ingen adgang" }, { status: 403 }) }
  if (!isUuid(body?.id)) return NextResponse.json({ ok: false, message: "Forslaget findes ikke." }, { status: 400 })
  if (!aiOn(await loadAiSettings(w.org.id), w.area)) return NextResponse.json({ ok: false, message: "Jarvis er slået fra her." }, { status: 403 })
  const db = createAdminClient()
  const approve = body?.approve === true
  const { data: a } = await db.from("ai_actions").update({ status: approve ? "running" : "cancelled", decided_at: new Date().toISOString() })
    .eq("id", body!.id as string).eq("org_id", w.org.id).eq("user_id", w.ctx.user.id).eq("actor_id", w.user.id).eq("area", w.area).eq("status", "pending").gte("created_at", new Date(Date.now() - 3600000).toISOString())
    .select("id, kind, payload, customer_id").maybeSingle()
  if (!a) return NextResponse.json({ ok: false, message: "Forslaget er udløbet eller allerede besvaret." })
  if (!approve) return NextResponse.json({ ok: true, message: "Annulleret." })
  let r: { ok: boolean; message: string }
  try {
    r = a.customer_id && a.customer_id !== w.actCustomerId ? { ok: false, message: "Forslaget hører til en anden kunde." } : await execute(String(a.kind), (a.payload ?? {}) as Record<string, unknown>, w)
  } catch (e) {
    console.error(`[jarvis] action ${a.kind} failed`, e)
    r = { ok: false, message: "Det lykkedes ikke. Prøv selv på siden." }
  }
  await db.from("ai_actions").update({ status: r.ok ? "done" : "failed", result: r.message }).eq("id", a.id)
  return NextResponse.json(r)
}
