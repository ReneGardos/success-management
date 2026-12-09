import Link from "next/link"
import { ChevronRight, Clock, KeyRound, MapPin, Phone } from "lucide-react"
import { mapsLink } from "@/lib/geo"
import { shiftAddress, shiftName, type Shift } from "@/lib/backend/shifts"
import { formatTime } from "@/lib/time"

const statusLabels: Record<string, string> = { scheduled: "Planlagt", in_progress: "I gang", completed: "Udført", cancelled: "Aflyst" }

/** Shift details for the employee: time, address (maps), access, contact and instructions. */
export default function ShiftCard({ shift, children, highlight, href, hideAccess }: { shift: Shift; children?: React.ReactNode; highlight?: boolean; href?: string; hideAccess?: boolean }) {
  const address = shiftAddress(shift)
  return (
    <article className={`pt-shift${highlight ? " is-now" : ""}${shift.status === "completed" ? " is-done" : ""}`}>
      <header>
        <div><h3>{href ? <Link href={href} className="pt-shift-link">{shiftName(shift)} <ChevronRight className="size-4 inline" /></Link> : shiftName(shift)}</h3>{shift.location?.name && shift.title && <p>{shift.location.name}</p>}</div>
        <span className={`pt-pill s-${shift.status}`}>{statusLabels[shift.status] ?? shift.status}</span>
      </header>
      {shift.scheduled_start && <p className="pt-row"><Clock className="size-4" /> {formatTime(shift.scheduled_start)}{shift.scheduled_end ? `–${formatTime(shift.scheduled_end)}` : ""}</p>}
      {address && <a className="pt-row pt-link" href={mapsLink(address)} target="_blank" rel="noreferrer"><MapPin className="size-4" /> {address}</a>}
      {!hideAccess && (shift.location?.door_code || shift.location?.alarm_code || shift.location?.key_info || shift.location?.access_notes) && <p className="pt-access"><KeyRound className="size-4" /> {href ? "Kode og adgang står på vagten – tryk for at se" : shift.location?.access_notes ?? "Se adgang på vagten"}</p>}
      {!hideAccess && shift.location?.contact_phone && <a className="pt-row" href={`tel:${shift.location.contact_phone.replace(/\s+/g, "")}`}><Phone className="size-4" /> {shift.location.contact_name ?? "Kontakt"}: {shift.location.contact_phone}</a>}
      {shift.notes && <p className="pt-notes">{shift.notes}</p>}
      {children}
    </article>
  )
}
