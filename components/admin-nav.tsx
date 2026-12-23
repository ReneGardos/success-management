"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import NotificationBell from "@/components/notification-bell"
import { Building2, CalendarDays, Clock, Contact, ExternalLink, Kanban, LayoutDashboard, LogOut, MapPin, Menu, MessagesSquare, Receipt, Search, Settings, ShieldCheck, Sparkles, Users, X } from "lucide-react"

type Item = { href: string; label: string }
type Section = Item & { icon: typeof Menu; sub?: Item[] }

/** Nine places to go. The pages that belong together are shown under the one that is open. Keep `guide` in lib/ai/prompt.ts in step. */
export const sections: Section[] = [
  { href: "/admin", label: "Overblik", icon: LayoutDashboard },
  { href: "/admin/vagtplan", label: "Vagtplan", icon: CalendarDays, sub: [{ href: "/admin/vagtplan/forslag", label: "Forslag til bemanding" }, { href: "/admin/fravaer", label: "Fravær" }, { href: "/admin/besoeg", label: "Kundeønsker" }] },
  { href: "/admin/timer", label: "Timer og løn", icon: Clock, sub: [{ href: "/admin/loen", label: "Løn" }, { href: "/admin/noegletal", label: "Nøgletal" }] },
  { href: "/admin/steder", label: "Steder", icon: MapPin, sub: [{ href: "/admin/rapporter", label: "Rapporter" }, { href: "/admin/kvalitet", label: "Kvalitet" }, { href: "/admin/forsyning", label: "Forsyning" }] },
  { href: "/admin/kunder", label: "Kunder", icon: Contact, sub: [{ href: "/admin/feedback", label: "Kundefeedback" }] },
  { href: "/admin/leads", label: "Tilbud og salg", icon: Kanban, sub: [{ href: "/admin/tilbud", label: "Tilbud" }, { href: "/admin/prisliste", label: "Prisliste" }, { href: "/admin/udvikling", label: "Udvikling" }, { href: "/admin/statistik", label: "Hjemmesidens besøg" }] },
  { href: "/admin/fakturaer", label: "Fakturaer", icon: Receipt, sub: [{ href: "/admin/oekonomi", label: "Økonomi" }] },
  { href: "/admin/beskeder", label: "Beskeder", icon: MessagesSquare, sub: [{ href: "/admin/mail", label: "Indbakke (mail)" }] },
  { href: "/admin/brugere", label: "Medarbejdere", icon: Users, sub: [{ href: "/admin/dokumenter", label: "Dokumenter" }, { href: "/admin/kurser", label: "Kurser" }, { href: "/admin/se-som", label: "Se som medarbejder/kunde" }] },
  { href: "/admin/indstillinger", label: "Opsætning", icon: Settings, sub: [{ href: "/admin/automatisering", label: "Automatisering" }, { href: "/admin/jarvis", label: "Jarvis" }, { href: "/admin/hjemmesider", label: "Hjemmesider og API" }] },
]
const pages = sections.flatMap((s) => [{ href: s.href, label: s.label, section: s }, ...(s.sub ?? []).map((x) => ({ ...x, section: s }))])
const openJarvis = () => window.dispatchEvent(new CustomEvent("jarvis:ask", { detail: "" }))

type NavOrg = { id: string; name: string; logoUrl: string | null; website: string | null }
type NavMembership = { orgId: string; name: string; role: string }

/** Admin sidebar + topbar with organization switcher. */
export default function AdminNav({ org, memberships, isSuperadmin, pushKey = "", badges = {}, jarvis = false }: { org: NavOrg; memberships: NavMembership[]; isSuperadmin: boolean; pushKey?: string; badges?: Record<string, number>; jarvis?: boolean }) {
  const pathname = usePathname() ?? ""
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.key === "/" && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) {
        e.preventDefault()
        document.querySelector<HTMLInputElement>(".adm-search input")?.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const current = [...pages].sort((a, b) => b.href.length - a.href.length).find((l) => pathname === l.href || (l.href !== "/admin" && pathname.startsWith(`${l.href}/`)))
  const count = (s: Section) => [s, ...(s.sub ?? [])].reduce((t, x) => t + (badges[x.href] ?? 0), 0)
  const badge = (n: number) => (n ? <b className="adm-badge">{n}</b> : null)

  return (
    <>
      <aside className={`adm-sidebar${open ? " is-open" : ""}`} aria-label="Administration">
        <div className="adm-brand">
          <Link href="/admin" className="adm-brand-name">
            {org.logoUrl
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={org.logoUrl} alt={org.name} className="adm-brand-logo" />
              : <><Building2 className="size-5" aria-hidden="true" /> <span>{org.name}</span></>}
          </Link>
          <button type="button" className="adm-sidebar-close" onClick={() => setOpen(false)} aria-label="Luk menu"><X className="size-5" /></button>
        </div>
        {(memberships.length > 1 || isSuperadmin) && (
          <form action="/org/skift" method="get" className="adm-org-switch">
            <label htmlFor="adm-org">Virksomhed</label>
            <select id="adm-org" name="org" defaultValue={org.id} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
              {!memberships.some((m) => m.orgId === org.id) && <option value={org.id}>{org.name} (superadmin)</option>}
              {memberships.map((m) => <option key={m.orgId} value={m.orgId}>{m.name}</option>)}
            </select>
            <noscript><button type="submit">Skift</button></noscript>
          </form>
        )}
        <nav className="adm-menu">
          {sections.map((s) => {
            const Icon = s.icon
            const here = current?.section === s
            return (
              <div key={s.href} className={here ? "is-here" : undefined}>
                <Link href={s.href} aria-current={current?.href === s.href ? "page" : undefined}><Icon className="size-[18px]" aria-hidden="true" /><span>{s.label}</span>{badge(here && s.sub ? badges[s.href] ?? 0 : count(s))}</Link>
                {here && s.sub && <div className="adm-sub">{s.sub.map((x) => <Link key={x.href} href={x.href} aria-current={current?.href === x.href ? "page" : undefined}><span>{x.label}</span>{badge(badges[x.href] ?? 0)}</Link>)}</div>}
              </div>
            )
          })}
        </nav>
        <div className="adm-sidebar-foot">
          {isSuperadmin && <Link href="/superadmin"><ShieldCheck className="size-4" aria-hidden="true" /> Superadmin</Link>}
          {org.website && <a href={`https://${org.website.replace(/^https?:\/\//, "")}`} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden="true" /> Se hjemmesiden</a>}
        </div>
      </aside>
      {open && <button type="button" className="adm-backdrop" aria-label="Luk menu" onClick={() => setOpen(false)} />}

      <header className="adm-topbar">
        <button type="button" className="adm-toggle" onClick={() => setOpen(true)} aria-label="Åbn menu" aria-expanded={open}><Menu className="size-5" /></button>
        <nav aria-label="Brødkrumme" className="adm-crumbs"><Link href="/admin">{org.name}</Link>{current && current.href !== "/admin" && <>{current.section.href !== current.href && <><span>/</span><Link href={current.section.href}>{current.section.label}</Link></>}<span>/</span><strong>{current.label}</strong></>}</nav>
        <form action="/admin/soeg" method="get" className="adm-search" role="search">
          <Search className="size-4" aria-hidden="true" />
          <input name="q" type="search" placeholder="Søg kunder, leads, tilbud, fakturaer…" aria-label="Søg" />
          <kbd className="adm-hide-sm">/</kbd>
        </form>
        <div className="adm-topbar-actions">
          <NotificationBell pushKey={pushKey} />
          <Link href="/admin/fakturaer" className="adm-btn adm-btn-light adm-hide-sm">Faktura</Link>
          <Link href="/admin/vagtplan?ny=1" className="adm-btn adm-btn-primary adm-hide-sm">+ Ny vagt</Link>
          <form action="/auth/sign-out" method="post"><button type="submit" className="adm-btn adm-btn-light" aria-label="Log ud"><LogOut className="size-4" aria-hidden="true" /><span className="adm-hide-sm">Log ud</span></button></form>
        </div>
      </header>
      <nav className={`adm-tabs${jarvis ? "" : " is-four"}`} aria-label="Genveje">
        <Link href="/admin" aria-current={current?.section.href === "/admin" ? "page" : undefined}><LayoutDashboard aria-hidden="true" /> Overblik</Link>
        <Link href="/admin/vagtplan" aria-current={current?.section.href === "/admin/vagtplan" ? "page" : undefined}><CalendarDays aria-hidden="true" /> Vagtplan</Link>
        {jarvis && <button type="button" onClick={openJarvis}><Sparkles aria-hidden="true" /> Jarvis</button>}
        <Link href="/admin/beskeder" aria-current={current?.section.href === "/admin/beskeder" ? "page" : undefined}><MessagesSquare aria-hidden="true" /> Beskeder{badge(badges["/admin/beskeder"] ?? 0)}</Link>
        <button type="button" onClick={() => setOpen(true)} aria-expanded={open}><Menu aria-hidden="true" /> Mere</button>
      </nav>
    </>
  )
}
