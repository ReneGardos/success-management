"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"

export async function saveJarvis(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const on = (k: string) => formData.get(k) === "on"
  const limit = Number(String(formData.get("monthly_usd_limit") ?? "10").replace(",", "."))
  const { error } = await createAdminClient().from("ai_settings").upsert({
    org_id: org.id, admin_on: on("admin_on"), employee_on: on("employee_on"), customer_on: on("customer_on"),
    monthly_usd_limit: Number.isFinite(limit) ? Math.min(1000, Math.max(0, limit)) : 10,
    house_rules: String(formData.get("house_rules") ?? "").trim().slice(0, 4000) || null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "org_id" })
  revalidatePath("/", "layout")
  redirect(`/admin/jarvis?${error ? "fejl" : "gemt"}=1`)
}
