import Link from "next/link"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { addDays, mondayOf } from "@/lib/time"

export type DayMarks = { dots: ("mine" | "open" | "done" | "cancel")[]; off?: boolean }

const shiftMonth = (month: string, n: number) => {
  const d = new Date(`${month}-01T12:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 7)
}
export const monthGrid = (month: string) => { const start = mondayOf(`${month}-01`); return { start, end: addDays(start, 42), days: Array.from({ length: 42 }, (_, i) => addDays(start, i)) } }
export const validMonth = (v: string | undefined, fallback: string) => (v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : fallback)

/** Tappable month calendar: dots show what happens each day; tapping a day selects it. Pure links, no script. */
export default function MonthCalendar({ month, today, selected, marks, href, legend }: {
  month: string
  today: string
  selected: string
  marks: Record<string, DayMarks>
  /** Builds the link for a month and (optionally) a selected day. */
  href: (month: string, day?: string) => string
  legend?: { cls: "" | "is-open" | "is-done"; label: string }[]
}) {
  const { days } = monthGrid(month)
  const title = new Date(`${month}-01T12:00:00Z`).toLocaleDateString("da-DK", { month: "long", year: "numeric", timeZone: "UTC" })
  return (
    <div className="mc">
      <div className="mc-head">
        <strong>{title}</strong>
        <nav aria-label="Skift måned">
          <Link href={href(shiftMonth(month, -1))} aria-label="Forrige måned" scroll={false}><ChevronLeft className="size-4" /></Link>
          <Link href={href(today.slice(0, 7), today)} scroll={false}>I dag</Link>
          <Link href={href(shiftMonth(month, 1))} aria-label="Næste måned" scroll={false}><ChevronRight className="size-4" /></Link>
        </nav>
      </div>
      <div className="mc-grid" role="grid" aria-label={title}>
        {["man", "tir", "ons", "tor", "fre", "lør", "søn"].map((w) => <span key={w} className="mc-wd">{w}</span>)}
        {days.map((d) => {
          const m = marks[d]
          const dots = m?.dots ?? []
          const inMonth = d.slice(0, 7) === month
          return (
            <Link key={d} href={href(month, d)} scroll={false} className={`mc-day${inMonth ? "" : " is-out"}${d === today ? " is-today" : ""}${d === selected ? " is-sel" : ""}${m?.off ? " is-off" : ""}`} aria-current={d === selected ? "date" : undefined} aria-label={`${new Date(`${d}T12:00:00Z`).toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}${dots.length ? `, ${dots.length} ${dots.length === 1 ? "aftale" : "aftaler"}` : ""}`}>
              <strong>{Number(d.slice(8))}</strong>
              <i>{dots.slice(0, 3).map((k, i) => <b key={i} className={k === "open" ? "is-open" : k === "done" ? "is-done" : k === "cancel" ? "is-cancel" : undefined} />)}{dots.length > 3 ? <em>+{dots.length - 3}</em> : null}</i>
            </Link>
          )
        })}
      </div>
      {legend && <p className="mc-legend">{legend.map((l) => <span key={l.label}><b className={l.cls || undefined} /> {l.label}</span>)}</p>}
    </div>
  )
}
