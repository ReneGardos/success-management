import { runTool } from "@/lib/ai/tools"
import type { Who } from "@/lib/ai/who"

type Shift = { sted?: string; dato?: string | null; start?: string | null; slut?: string | null; medarbejdere?: { navn: string }[] }
const day = (d?: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("da-DK", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "")
const line = (x: Shift) => `- ${day(x.dato)} kl. ${x.start ?? "?"}${x.slut ? `–${x.slut}` : ""}: ${x.sted ?? "Vagt"}${x.medarbejdere ? ` (${x.medarbejdere.map((m) => m.navn).join(", ") || "ingen på vagten"})` : ""}`

/** The most useful facts straight from the database, shown when the language model cannot be reached. */
export async function basics(w: Who): Promise<string> {
  const rows = async (tool: string, key?: string) => {
    const { data } = await runTool(tool, {}, w)
    const v = key ? (data as Record<string, unknown> | null)?.[key] : data
    return Array.isArray(v) ? v : []
  }
  if (w.area === "admin") {
    const [todo, shifts] = await Promise.all([rows("kraever_handling"), rows("vagter", "vagter")])
    return [
      todo.length ? `**Kræver handling**\n${(todo as { titel: string; detalje: string }[]).slice(0, 6).map((x) => `- ${x.titel} (${x.detalje})`).join("\n")}` : "Intet kræver handling lige nu.",
      shifts.length ? `**Næste vagter**\n${(shifts as Shift[]).slice(0, 5).map(line).join("\n")}` : "Ingen vagter de næste 7 dage.",
    ].join("\n\n")
  }
  if (w.area === "employee") {
    const shifts = (await rows("mine_vagter", "vagter")) as Shift[]
    return shifts.length ? `**Dine næste vagter**\n${shifts.slice(0, 5).map(line).join("\n")}` : "Du har ingen vagter de næste 14 dage."
  }
  const visits = (await rows("mine_besoeg")) as Shift[]
  return visits.length ? `**Jeres næste besøg**\n${visits.slice(0, 5).map(line).join("\n")}` : "Der er ingen planlagte besøg de næste 30 dage."
}
