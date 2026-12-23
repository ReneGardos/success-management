import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { AiError, askModel, MODEL_FAST, MODEL_SMART, type Msg } from "@/lib/ai/gateway"
import { cleanHistory, parseArgs, str } from "@/lib/ai/schema"
import { basics } from "@/lib/ai/basics"
import { systemPrompt } from "@/lib/ai/prompt"
import { proposeFromText, runTool, stepLabels, toolsFor, type Proposal } from "@/lib/ai/tools"
import { aiOn, loadAiSettings, monthUsage, whoAsks, type Who } from "@/lib/ai/who"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const MAX_ROUNDS = 7
const PER_USER_DAY = { admin: 150, employee: 40, customer: 20 } as const
const say = (message: string, status: number) => NextResponse.json({ ok: false, message }, { status })

/** Chat with Jarvis. Answers as lines of JSON: {t:"step"}, {t:"proposal"}, {t:"text"} or {t:"error"}. */
export async function POST(request: Request) {
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) return say("Ugyldig forespørgsel.", 415)
  const body = (await request.json().catch(() => null)) as { area?: unknown; messages?: unknown; page?: unknown } | null
  let w: Who
  try { w = await whoAsks(body?.area) } catch (e) { return say(e instanceof Error ? e.message : "Ingen adgang", 403) }
  const history = cleanHistory(body?.messages)
  if (!history.length) return say("Skriv et spørgsmål.", 400)

  const [settings, usage] = await Promise.all([loadAiSettings(w.org.id), monthUsage(w.org.id, w.ctx.user.id).catch((e) => { console.error("[jarvis]", e); return null })])
  if (!aiOn(settings, w.area)) return say("Jarvis er slået fra her.", 403)
  if (!usage) return say("Jarvis kan ikke læse månedens forbrug lige nu. Prøv igen om lidt.", 503)
  if (usage.cost >= settings.monthly_usd_limit) return say(w.area === "admin" ? "Jarvis har nået månedens beløbsgrænse. Den kan hæves under Jarvis i menuen." : "Jarvis holder pause resten af måneden. Skriv til kontoret i stedet.", 429)
  if (usage.user_day >= PER_USER_DAY[w.area]) return say("Du har spurgt Jarvis rigtig mange gange i dag. Prøv igen i morgen.", 429)

  const page = str(body?.page, 80).replace(/[^\w/æøå-]/gi, "")
  const messages: Msg[] = [{ role: "system", content: systemPrompt(w, settings.house_rules, page) }, ...history]
  const tools = toolsFor(w)
  const total = { model: "", input: 0, output: 0, cost: 0 }
  const enc = new TextEncoder()
  const deadline = AbortSignal.timeout(54000)

  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: Record<string, unknown>) => { try { controller.enqueue(enc.encode(`${JSON.stringify(o)}\n`)) } catch {} }
      let proposals = 0
      try {
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const last = round === MAX_ROUNDS - 1
          const r = await askModel(w.area === "admin" ? MODEL_SMART : MODEL_FAST, last ? [...messages, { role: "user", content: "Svar nu kort med det, du har fundet. Brug ikke flere værktøjer." }] : messages, last ? [] : tools, 2500, deadline)
          total.model = r.model; total.input += r.input; total.output += r.output; total.cost += r.cost
          if (!r.toolCalls.length) {
            send({ t: "text", text: r.content.trim() || (proposals ? "Forslaget er klar til godkendelse." : "Det kunne jeg ikke finde et svar på. Prøv at spørge på en anden måde.") })
            break
          }
          messages.push({ role: "assistant", content: r.content || null, tool_calls: r.toolCalls })
          for (const c of r.toolCalls.slice(0, 8)) send({ t: "step", text: stepLabels[c.function.name] ?? "Gør et forslag klar" })
          const results = await Promise.all(r.toolCalls.map(async (c, i): Promise<{ data: unknown; proposal?: Proposal }> => {
            if (i >= 8) return { data: { fejl: "For mange opslag på én gang." } }
            try { return await runTool(c.function.name, parseArgs(c.function.arguments), w) } catch (e) { console.error(`[jarvis] tool ${c.function.name} failed`, e); return { data: { fejl: "Opslaget fejlede." } } }
          }))
          results.forEach((res, i) => {
            if (res.proposal) { proposals++; send({ t: "proposal", proposal: res.proposal }) }
            const text = JSON.stringify(res.data)
            messages.push({ role: "tool", tool_call_id: r.toolCalls[i].id, content: text.length > 24000 ? `${text.slice(0, 24000)} …(afkortet, spørg om en kortere periode)` : text })
          })
        }
      } catch (e) {
        console.error("[jarvis]", e instanceof AiError ? `${e.code} ${e.status} ${e.message}` : e)
        const msg = e instanceof AiError && e.code === "auth" ? "Jarvis har ikke adgang til AI-tjenesten endnu."
          : e instanceof AiError && e.code === "credit" ? "AI-kontoen hos Vercel mangler kredit eller betalingskort."
          : e instanceof AiError && e.code === "busy" ? "AI-tjenesten har travlt. Prøv igen om lidt."
          : deadline.aborted ? "Det tog for lang tid. Prøv med et mere afgrænset spørgsmål." : "Noget gik galt. Prøv igen."
        // The model is out of reach: still give the facts, taken straight from the database.
        if (e instanceof AiError && e.code !== "other" && !proposals) {
          // "Tilføj Danmarksgade 31, 7430 Ikast" needs no language model: the address register is enough.
          const added = w.area === "admin" ? await proposeFromText(history[history.length - 1].content, w).catch(() => null) : null
          if (added) { if (added.proposal) send({ t: "proposal", proposal: added.proposal }); send({ t: "text", text: added.text }); return }
          const facts = await basics(w).catch(() => "")
          if (facts) send({ t: "text", text: `${facts}\n\n*${w.area === "admin" ? msg : "Jeg kan ikke svare på spørgsmål lige nu"}${w.area === "admin" ? " Derfor viser jeg kun det vigtigste fra jeres data." : ". Skriv til kontoret under Beskeder."}*` })
          if (facts) return
        }
        send({ t: "error", text: w.area === "admin" || !(e instanceof AiError) || e.code === "busy" ? msg : "Jarvis er ikke klar lige nu. Skriv til kontoret i stedet." })
      } finally {
        if (total.input || total.output) await createAdminClient().from("ai_usage").insert({ org_id: w.org.id, user_id: w.ctx.user.id, area: w.area, model: total.model, input_tokens: total.input, output_tokens: total.output, cost_usd: total.cost })
        try { controller.close() } catch {}
      }
    },
  })
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } })
}
