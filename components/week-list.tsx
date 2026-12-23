import Link from "next/link"
import type { BoardShift } from "@/components/shift-board"

type Day = { date: string; label: string; isToday: boolean }

/** The week as a list, for phones. Tap a shift to change it or put people on it. */
export default function WeekList({ days, shifts, names, editHref, newHref }: { days: Day[]; shifts: BoardShift[]; names: Map<string, string>; editHref: string; newHref: string }) {
  const now = days.findIndex((d) => d.isToday)
  const past = now > 0 ? days.slice(0, now) : []
  const earlier = shifts.filter((s) => s.status !== "cancelled" && past.some((d) => d.date === s.date)).length
  const section = (d: Day) => {
        const list = shifts.filter((s) => s.date === d.date && s.status !== "cancelled").sort((a, b) => a.time.localeCompare(b.time))
        return (
          <section key={d.date} className={d.isToday ? "is-today" : undefined}>
            <h2>{d.isToday ? "I dag, " : ""}{d.label}<Link href={`${newHref}${d.date}`} aria-label={`Ny vagt ${d.label}`}>+ Vagt</Link></h2>
            {list.length ? (
              <ul>
                {list.map((s) => {
                  const state = s.missing ? ["is-open", `Mangler ${s.missing}`] : s.checkedIn.length ? ["is-in", "I gang"] : s.status === "completed" ? ["is-done", "Udført"] : null
                  return <li key={s.id}><Link href={`${editHref}${s.id}#folk`}><time>{s.time}</time><span><strong>{s.name}</strong><small>{s.employeeIds.map((id) => (names.get(id) ?? "Ukendt").split(" ")[0]).join(", ") || "Ingen endnu"}</small></span>{state && <em className={state[0]}>{state[1]}</em>}</Link></li>
                })}
              </ul>
            ) : <p>Ingen vagter</p>}
          </section>
        )
  }
  return (
    <div className="wl">
      {past.length > 0 && <details><summary>Tidligere på ugen ({earlier} {earlier === 1 ? "vagt" : "vagter"})</summary>{past.map(section)}</details>}
      {days.slice(past.length).map(section)}
    </div>
  )
}
