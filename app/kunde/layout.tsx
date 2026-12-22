import PortalShell from "@/components/portal-shell"
import { createAdminClient } from "@/lib/supabase/admin"
import { customerPortal } from "@/lib/portal"
import { memberUnread } from "@/lib/backend/chat"

export const metadata = { title: { default: "Kundeportal", template: "%s · Kundeportal" }, robots: { index: false, follow: false } }

export default async function CustomerLayout({ children }: { children: React.ReactNode }) {
  const p = await customerPortal()
  const [{ count: unpaid }, unread] = await Promise.all([
    createAdminClient().from("invoices").select("id", { count: "exact", head: true }).eq("org_id", p.org.id).eq("status", "sent").in("customer_id", p.ids),
    memberUnread(p.org.id, "customer", p.customerIds[0]),
  ])
  const c = p.customers[0]
  return (
    <PortalShell
      org={p.org}
      title={p.org.name}
      subtitle={`Kundeportal${c ? ` · ${c.company || c.name}` : ""}`}
      root="/kunde"
      preview={p.preview}
      acting={p.acting}
      viewer={p.user.id}
      canSwitch={p.ctx.memberships.length > 1}
      items={[
        { href: "/kunde", label: "Oversigt", icon: "home" },
        { href: "/kunde/besoeg", label: "Besøg", icon: "calendar" },
        { href: "/kunde/beskeder", label: "Beskeder", icon: "chat", badge: unread },
        { href: "/kunde/rapporter", label: "Rapporter", icon: "report" },
        { href: "/kunde/plan", label: "Rengøringsplan", icon: "clean" },
        { href: "/kunde/fakturaer", label: "Fakturaer", icon: "invoice", badge: unpaid ?? 0 },
        { href: "/kunde/tilbud", label: "Tilbud", icon: "quote" },
        { href: "/kunde/bestil", label: "Bestil", icon: "order" },
        { href: "/kunde/feedback", label: "Besked og billede", icon: "feedback" },
        { href: "/kunde/dokumenter", label: "Dokumenter", icon: "doc" },
        { href: "/kunde/profil", label: "Profil", icon: "user" },
      ]}
    >
      {children}
    </PortalShell>
  )
}
