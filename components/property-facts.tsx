import { FIELD_LABELS, showValue, STATUS_LABELS, type FieldKey, type PropertyData } from "@/lib/property"

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen", day: "numeric", month: "short", year: "numeric" }) : "")

/** Every fact with its status, source and date. Used both before a location is created and on the location itself. */
export default function PropertyFacts({ data }: { data: PropertyData }) {
  const keys = (Object.keys(FIELD_LABELS) as FieldKey[]).filter((k) => data[k])
  const known = keys.filter((k) => data[k]!.value !== null)
  const empty = keys.filter((k) => data[k]!.value === null)
  return (
    <>
      <dl className="pf">
        {known.map((k) => { const f = data[k]!; return (
          <div key={k}>
            <dt>{FIELD_LABELS[k]}</dt>
            <dd><strong>{showValue(k, f)}</strong><span className={`pf-tag is-${f.status}`}>{STATUS_LABELS[f.status]}</span></dd>
            <small>{[f.source, when(f.at), f.note].filter(Boolean).join(" · ")}</small>
          </div>
        ) })}
      </dl>
      {empty.length > 0 && <p className="pf-empty"><span className="pf-tag is-missing">{STATUS_LABELS.missing}</span> {empty.map((k) => FIELD_LABELS[k].toLowerCase()).join(", ")}.{[...new Set(empty.map((k) => data[k]!.note).filter(Boolean))].map((n) => ` ${n}.`)}</p>}
    </>
  )
}
