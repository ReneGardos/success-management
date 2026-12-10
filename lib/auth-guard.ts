import { redirect } from "next/navigation"
import { headers } from "next/headers"
import { getActAs } from "@/lib/view-as"
import { getOrgContext, isAdminRole, type Org, type OrgContext, type OrgRole } from "@/lib/org"

/** Coarse role used for access checks. "admin" covers both owner and admin. */
export type Role = "admin" | "employee" | "customer"

const coarse = (role: OrgRole | null): Role | null => (isAdminRole(role) ? "admin" : role === "employee" ? "employee" : role === "customer" ? "customer" : null)

export type Guarded = { user: OrgContext["user"]; role: Role; orgRole: OrgRole; fullName: string | null; org: Org; ctx: OrgContext; /** Superadmin test mode in the customer portal: the customer acted as. */ actCustomerId?: string | null }

/** Returns the signed-in user, active organization and role, or redirects. Use in pages. */
export async function requireRolePage(allowed: Role[], next: string): Promise<Guarded> {
  const ctx = await getOrgContext()
  if (!ctx) redirect(`/auth/login?next=${encodeURIComponent(next)}`)
  if (!ctx.org || !ctx.orgRole) redirect(ctx.isSuperadmin ? "/superadmin" : "/vaelg-virksomhed")
  const role = coarse(ctx.orgRole)!
  if (!allowed.includes(role)) redirect("/")
  return { user: ctx.user, role, orgRole: ctx.orgRole, fullName: ctx.fullName, org: ctx.org, ctx }
}

/**
 * Throws unless the caller has one of the roles in the active organization. Use in server actions.
 * Superadmin test mode ("Se som"): an action sent from the employee app runs as the chosen employee,
 * and one sent from the customer portal runs for the chosen customer. Actions from admin pages are never affected.
 */
export async function requireRoleAction(allowed: Role[]): Promise<Guarded> {
  const ctx = await getOrgContext()
  if (!ctx) throw new Error("Ikke logget ind")
  if (!ctx.org || !ctx.orgRole) throw new Error("Vælg en virksomhed først")
  const role = coarse(ctx.orgRole)!
  if (!allowed.includes(role)) throw new Error("Ingen adgang")
  const base: Guarded = { user: ctx.user, role, orgRole: ctx.orgRole, fullName: ctx.fullName, org: ctx.org, ctx, actCustomerId: null }
  if (!ctx.isSuperadmin) return base
  const act = await getActAs(ctx)
  if (!act) return base
  let from = ""
  try { from = new URL((await headers()).get("referer") ?? "").pathname } catch {}
  if (act.type === "employee" && allowed.includes("employee") && from.startsWith("/medarbejder")) {
    console.log(`[act-as] superadmin ${ctx.user.id} acts as employee ${act.id} in ${ctx.org.id} (${from})`)
    return { ...base, user: { id: act.id, email: null }, role: "employee", orgRole: "employee", fullName: act.name }
  }
  if (act.type === "customer" && allowed.includes("customer") && from.startsWith("/kunde")) {
    console.log(`[act-as] superadmin ${ctx.user.id} acts for customer ${act.id} in ${ctx.org.id} (${from})`)
    return { ...base, role: "customer", orgRole: "customer", actCustomerId: act.id }
  }
  return base
}

export async function requireSuperadminPage() {
  const ctx = await getOrgContext()
  if (!ctx) redirect("/auth/login?next=/superadmin")
  if (!ctx.isSuperadmin) redirect("/")
  return ctx
}

export async function requireSuperadminAction() {
  const ctx = await getOrgContext()
  if (!ctx?.isSuperadmin) throw new Error("Ingen adgang")
  return ctx
}
