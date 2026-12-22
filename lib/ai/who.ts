import { requireRoleAction, type Guarded } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { customerIdsFor } from "@/lib/backend/customers"
import { getViewAs } from "@/lib/view-as"
import type { Area } from "@/lib/ai/schema"

export type AiSettings = { admin_on: boolean; employee_on: boolean; customer_on: boolean; monthly_usd_limit: number; house_rules: string | null }
export const defaultAi: AiSettings = { admin_on: true, employee_on: true, customer_on: false, monthly_usd_limit: 10, house_rules: null }

export async function loadAiSettings(orgId: string): Promise<AiSettings> {
  const { data } = await createAdminClient().from("ai_settings").select("admin_on, employee_on, customer_on, monthly_usd_limit, house_rules").eq("org_id", orgId).maybeSingle()
  return data ? { ...(data as AiSettings), monthly_usd_limit: Number(data.monthly_usd_limit) } : defaultAi
}
export const aiOn = (s: AiSettings, area: Area) => (area === "admin" ? s.admin_on : area === "employee" ? s.employee_on : s.customer_on)

export type Who = Guarded & { area: Area; customerIds: string[] }

/** Who is asking, and in which area. The area decides which data Jarvis can see; the role is checked on every request. */
export async function whoAsks(area: unknown): Promise<Who> {
  if (area !== "admin" && area !== "employee" && area !== "customer") throw new Error("Ukendt område")
  const g = await requireRoleAction(area === "admin" ? ["admin"] : area === "employee" ? ["employee", "admin"] : ["customer", "admin"])
  if (area !== "admin" && (await getViewAs(g.ctx))) throw new Error("Visning er skrivebeskyttet.")
  const customerIds = area === "customer" ? (g.actCustomerId ? [g.actCustomerId] : await customerIdsFor(g.org.id, g.user.id, g.user.email)) : []
  return { ...g, area, customerIds: customerIds.map(String) }
}

export async function monthUsage(orgId: string) {
  const now = new Date()
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
  const { data } = await createAdminClient().from("ai_usage").select("cost_usd, area, user_id, created_at").eq("org_id", orgId).gte("created_at", from).limit(20000)
  return data ?? []
}
