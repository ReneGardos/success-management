import Link from "next/link"
import { dayList, type DayBoard } from "@/lib/day-board"

/** Today: a timeline on wide screens, a list on phones. */
export default function DayTimeline({ board, hrefOf }: { board: DayBoard; hrefOf: (id: string) => string }) {
  return (
    <>
      <div className="dt" role="group" aria-label="Dagens vagter på en tidslinje">
        <div className="dt-in">
          <div className="dt-row dt-head" aria-hidden="true"><span /><div>{board.ticks.map((t) => <i key={t.label} style={{ left: `${t.left}%` }}>{t.label}</i>)}</div></div>
          <div className="dt-rows">
            <div className="dt-lines" aria-hidden="true">{board.ticks.map((t) => <i key={t.label} style={{ left: `${t.left}%` }} />)}{board.now && <b style={{ left: `${board.now.left}%` }} />}</div>
            {board.rows.map((r) => (
              <div key={r.key} className={`dt-row${r.open ? " is-open" : ""}`}>
                <strong>{r.name}</strong>
                <div style={{ height: 14 + r.lanes * 46 - 4 }}>
                  {r.blocks.map((b) => (
                    <Link key={b.id} href={hrefOf(b.id)} className={`is-${b.kind}`} style={{ left: `${b.left}%`, width: `calc(${b.width}% - 2px)`, top: 7 + b.lane * 46 }} title={`${b.place}, ${b.time}, ${b.state}`}>
                      <span>{b.place}</span><small>{b.kind === "plan" && b.state === "Planlagt" ? b.time : b.state}</small>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {board.now && <div className="dt-row dt-now" aria-hidden="true"><span /><div><i style={{ left: `${Math.min(92, Math.max(4, board.now.left))}%` }}>Nu {board.now.label}</i></div></div>}
        </div>
      </div>
      <ul className="dl">
        {dayList(board).map((s) => (
          <li key={s.id}><Link href={hrefOf(s.id)}><time>{s.time.slice(0, 5)}</time><span><strong>{s.place}</strong><small>{s.people.join(", ") || "Ingen endnu"}</small></span><em className={`is-${s.kind}`}>{s.kind === "open" ? "Mangler folk" : s.state}</em></Link></li>
        ))}
      </ul>
    </>
  )
}
