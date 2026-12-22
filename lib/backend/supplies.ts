import { createAdminClient } from "@/lib/supabase/admin"

/** Opens a missing supply request once per product and location. */
export async function openSupplyRequest(orgId: string, fields: { location_id: string | null; job_id: string | null; report_id: string | null; product_id: string | null; employee_id: string; message: string; urgent: boolean }) {
  const db = createAdminClient()
  if (fields.product_id && fields.location_id) {
    const { data: open } = await db.from("supply_requests").select("id").eq("org_id", orgId).eq("location_id", fields.location_id).eq("product_id", fields.product_id).neq("status", "done").limit(1)
    if (open?.length) return false
  }
  await db.from("supply_requests").insert({ org_id: orgId, ...fields })
  return true
}
