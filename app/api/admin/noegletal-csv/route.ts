import { NextRequest, NextResponse } from "next/server"
import { getOrgContext, isAdminRole } from "@/lib/org"
import { listStaff } from "@/lib/backend/staff"
import { loadInsights } from "@/lib/backend/insights"
import { addDays, copenhagenToIso, dayKey, formatTime, todayLocal } from "@/lib/time"

export const runtime = "nodejs"

/** One row per visit with everything that is measured, for Excel or Power BI. */
export async function GET(request: NextRequest) {
  const ctx = await getOrgContext()
  if (!ctx) return NextResponse.json({ message: "Ikke logget ind" }, { status: 401 })
  if (!ctx.org || !isAdminRole(ctx.orgRole)) return NextResponse.json({ message: "Ingen adgang" }, { status: 403 })
  const org = ctx.org
  const asked = Number(request.nextUrl.searchParams.get("dage"))
  const days = [7, 30, 90].includes(asked) ? asked : 30
  const [{ visits }, { staff }] = await Promise.all([loadInsights(org.id, copenhagenToIso(addDays(todayLocal(), -(days - 1)), "00:00")!), listStaff(org.id)])
  const names = new Map(staff.map((s) => [s.id, s.name]))
  const num = (n: number | null, d = 2) => (n === null ? "" : n.toFixed(d).replace(".", ","))
  // Text typed by people must not be read as a formula by the spreadsheet.
  const esc = (v: unknown) => { const s = String(v ?? ""); return `"${(/^[=+@\t\r]|^-(?!\d)/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` }
  const gps = { ok: "På stedet", far: "Langt fra stedet", none: "Uden GPS" }
  const state = { done: "Gennemført", running: "I gang", missed: "Ingen check-in" }
  const rows = [
    ["Dato", "Sted", "Medarbejdere", "Status", "Planlagt start", "Planlagt slut", "Check-in", "Check-ud", "Forsinkelse (min)", "Planlagte timer", "Brugte timer", "GPS ved check-in", "Afstand (m)", "Forklaring", "Opgaver udført", "Opgaver i alt", "Rapport sendt", "Tjekliste sprunget over", "Glemte check-ud", "Bedømmelse"],
    ...visits.map((v) => [dayKey(v.start), v.place, v.employees.map((e) => names.get(e) ?? "Tidligere medarbejder").join(", "), state[v.state], formatTime(v.start), v.end ? formatTime(v.end) : "", v.checkIn ? formatTime(v.checkIn) : "", v.checkOut ? formatTime(v.checkOut) : "", v.delayMin ?? "", num(v.plannedH), num(v.actualH), v.gps ? gps[v.gps] : "", v.distanceM ?? "", v.reason ?? "", v.tasksDone, v.tasks, v.report ? "Ja" : "Nej", v.skipped ?? "", v.autoClosed ? "Ja" : "Nej", num(v.rating, 1)]),
  ]
  const csv = "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n")
  return new NextResponse(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="noegletal-${org.slug}-${days}-dage.csv"` } })
}
