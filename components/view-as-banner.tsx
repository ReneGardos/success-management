import { Eye, FlaskConical } from "lucide-react"
import type { ViewAs } from "@/lib/view-as"

/** Shown on employee/customer screens while an admin previews them (or a superadmin tests as them). */
export default function ViewAsBanner({ viewAs, acting }: { viewAs: ViewAs; acting?: boolean }) {
  const who = viewAs.type === "employee" ? "medarbejder" : "kunde"
  return (
    <div className={`viewas-bar${acting ? " is-test" : ""}`} role="status">
      {acting ? <FlaskConical className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
      <span className="viewas-text">
        <strong>{acting ? "Test" : "Visning"}: {viewAs.name}</strong>
        <small>{acting ? `Alt, du gør, gemmes som denne ${who}` : "Kun visning – knapperne er låst"}</small>
      </span>
      <a href="/admin/se-som" className="viewas-switch">Skift</a>
      <a href="/org/se-som?stop=1" className="viewas-stop">Afslut</a>
    </div>
  )
}
