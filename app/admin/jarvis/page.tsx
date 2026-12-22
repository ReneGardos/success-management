import { requireRolePage } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadAiSettings, monthUsage } from "@/lib/ai/who"
import { saveJarvis } from "./actions"

export const dynamic = "force-dynamic"
export const metadata = { title: "Jarvis" }

const areaLabel: Record<string, string> = { admin: "Kontoret", employee: "Medarbejdere", customer: "Kunder" }
const statusLabel: Record<string, string> = { pending: "Ikke besvaret", running: "I gang", done: "Udført", cancelled: "Annulleret", failed: "Mislykkedes" }

export default async function JarvisPage({ searchParams }: { searchParams: Promise<{ gemt?: string; fejl?: string }> }) {
  const { org } = await requireRolePage(["admin"], "/admin/jarvis")
  const sp = await searchParams
  const db = createAdminClient()
  const [s, usage, { data: actions }] = await Promise.all([
    loadAiSettings(org.id),
    monthUsage(org.id),
    db.from("ai_actions").select("id, user_id, area, summary, status, result, created_at").eq("org_id", org.id).order("created_at", { ascending: false }).limit(25),
  ])
  const ids = [...new Set((actions ?? []).map((a) => String(a.user_id)))]
  const { data: people } = ids.length ? await db.from("profiles").select("id, full_name").in("id", ids) : { data: [] }
  const name = new Map((people ?? []).map((p) => [String(p.id), (p.full_name as string | null) ?? "Ukendt"]))
  const spent = usage.reduce((t, u) => t + Number(u.cost_usd), 0)
  const usd = (n: number) => `${n.toLocaleString("da-DK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`

  return (
    <main className="admin-shell crm">
      <header className="crm-head"><div><p className="crm-kicker">{org.name}</p><h1>Jarvis</h1><p className="crm-head-sub">Jeres egen AI-assistent. Tryk på den runde knap nederst til højre for at spørge.</p></div></header>
      {sp.gemt && <p className="admin-notice is-ok" role="status">Indstillingerne er gemt.</p>}
      {sp.fejl && <p className="admin-notice is-error" role="alert">Indstillingerne blev ikke gemt. Prøv igen.</p>}
      <div className="crm-kpis">
        <div className="crm-kpi"><div className="crm-kpi-top"><span>Spørgsmål denne måned</span></div><div className="crm-kpi-row"><strong>{usage.length}</strong></div><div className="crm-kpi-foot"><small>{["admin", "employee", "customer"].map((a) => `${areaLabel[a]} ${usage.filter((u) => u.area === a).length}`).join(" · ")}</small></div></div>
        <div className="crm-kpi"><div className="crm-kpi-top"><span>Forbrug denne måned</span></div><div className="crm-kpi-row"><strong>{usd(spent)}</strong></div><div className="crm-kpi-foot"><small>Grænse {usd(s.monthly_usd_limit)}</small></div></div>
      </div>
      <div className="crm-pairs" style={{ marginTop: 14 }}>
        <form action={saveJarvis} className="admin-form">
          <h2>Indstillinger</h2>
          <div className="admin-form-grid">
            <label className="admin-check-row span-2"><input type="checkbox" name="admin_on" defaultChecked={s.admin_on} /> Kontoret kan bruge Jarvis</label>
            <label className="admin-check-row span-2"><input type="checkbox" name="employee_on" defaultChecked={s.employee_on} /> Medarbejderne kan bruge Jarvis (kun egne vagter og timer, aldrig løn eller koder)</label>
            <label className="admin-check-row span-2"><input type="checkbox" name="customer_on" defaultChecked={s.customer_on} /> Kunderne kan bruge Jarvis (kun egne besøg, rapporter og fakturaer)</label>
            <label className="span-2">Højst pr. måned (USD). Jarvis stopper, når grænsen er nået.<input name="monthly_usd_limit" type="number" min={0} max={1000} step="0.5" defaultValue={s.monthly_usd_limit} /></label>
            <label className="span-2">Det skal Jarvis vide om os<textarea name="house_rules" rows={7} maxLength={4000} defaultValue={s.house_rules ?? ""} placeholder={"Fx\nVi svarer altid kunder inden for 24 timer.\nVed sygdom ringer man til Rene før kl. 7.\nVinduespudsning bestilles mindst en uge før."} /></label>
            <p className="span-2" style={{ margin: 0, fontSize: ".85rem", opacity: 0.8 }}>Skriv ikke koder eller private oplysninger her. Teksten bruges i alle svar, også til medarbejdere og kunder.</p>
            <div className="admin-form-actions span-2"><button type="submit" className="admin-primary">Gem</button></div>
          </div>
        </form>
        <article className="crm-card">
          <header className="crm-card-head"><div><h2>Det har Jarvis foreslået</h2><p>Intet udføres, før personen selv har trykket Godkend</p></div></header>
          {actions?.length ? (
            <ul className="crm-list">
              {actions.map((a) => (
                <li key={a.id}>
                  <span><strong>{a.summary}</strong><br /><small>{name.get(String(a.user_id)) ?? "Ukendt"} · {new Date(a.created_at).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}{a.status === "failed" && a.result ? ` · ${a.result}` : ""}</small></span>
                  <span className={`admin-badge ${a.status === "done" ? "status-won" : a.status === "failed" ? "status-new" : ""}`}>{statusLabel[a.status] ?? a.status}</span>
                </li>
              ))}
            </ul>
          ) : <p className="crm-empty">Ingen forslag endnu.</p>}
        </article>
      </div>
      <article className="crm-card" style={{ marginTop: 14 }}>
        <header className="crm-card-head"><div><h2>Data og sikkerhed</h2></div></header>
        <p style={{ margin: 0 }}>Spørgsmålet og de oplysninger, Jarvis slår op for at svare, sendes via Vercel til AI-leverandøren Anthropic. Det kan være navne, vagter, beskeder og fakturaer. Felterne med dør- og alarmkode sendes aldrig, så skriv koder dér og ikke i andre felter. Selve samtalen gemmes ikke i systemet, kun forbrug og forslag. Husk at nævne AI-leverandørerne i jeres privatlivspolitik og databehandleraftaler.</p>
      </article>
    </main>
  )
}
