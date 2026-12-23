import { createAdminClient } from "@/lib/supabase/admin"
import { runTool, toolsFor } from "@/lib/ai/tools"
import { basics } from "@/lib/ai/basics"
import { todayLocal } from "@/lib/time"
import type { Area } from "@/lib/ai/schema"
import type { Who } from "@/lib/ai/who"

const args: Record<string, () => Record<string, unknown>> = { ledige_medarbejdere: () => ({ date: todayLocal(), start: "08:00", end: "12:00" }), find_adresse: () => ({ text: "Danmarksgade 31, 7430 Ikast" }), ejendom: () => ({ address_id: "0a3f5092-0368-32b8-e044-0003ba298018" }), steder_i_naerheden: () => ({ address_id: "0a3f5092-0368-32b8-e044-0003ba298018" }) }

/** Runs the read-only lookups per organization and area. Returns names, status and size only – never content. */
export async function selfTest(orgIds: string[]) {
  const db = createAdminClient()
  const out: { area: Area; tool: string; ok: number; failed: string[]; maxChars: number }[] = []
  for (const area of ["admin", "employee", "customer"] as Area[]) {
    for (const t of [...toolsFor({ area }).map((x) => x.function.name).filter((n) => !n.startsWith("foreslaa_")), "basics"]) {
      const row = { area, tool: t, ok: 0, failed: [] as string[], maxChars: 0 }
      for (const id of orgIds) {
        const [{ data: a }, { data: c }, { data: org }] = await Promise.all([
          db.from("job_assignments").select("employee_id, job_id").eq("org_id", id).limit(1).maybeSingle(),
          db.from("customers").select("id").eq("org_id", id).limit(5),
          db.from("organizations").select("id, name").eq("id", id).maybeSingle(),
        ])
        const uid = a?.employee_id ? String(a.employee_id) : "00000000-0000-0000-0000-000000000000"
        const w = { area, org, user: { id: uid, email: null }, customerIds: (c ?? []).map((x) => String(x.id)) } as unknown as Who
        if (t === "vagt_detaljer" && !a) continue
        try {
          const data = t === "basics" ? await basics(w) : (await runTool(t, t === "vagt_detaljer" ? { shift_id: String(a!.job_id) } : args[t]?.() ?? {}, w)).data
          const err = (data as { fejl?: string } | null)?.fejl
          if (err) row.failed.push(err); else row.ok++
          row.maxChars = Math.max(row.maxChars, JSON.stringify(data)?.length ?? 0)
        } catch (e) { row.failed.push(e instanceof Error ? e.message.slice(0, 160) : "fejl") }
      }
      out.push(row)
    }
  }
  return out
}
