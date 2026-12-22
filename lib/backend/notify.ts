import { after } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { pushConfigured, sendPush } from "@/lib/backend/push"
import { appUrl, loadOrgById, orgSender, type Org } from "@/lib/org"
import { Resend } from "resend"

export type Note = { kind: string; title: string; body?: string | null; href?: string | null; /** Somebody is waiting right now: the office mailbox is told too, when no phone in the office receives notifications. */ urgent?: boolean }

async function pushAll(userIds: string[], payload: Record<string, unknown>) {
  if (!pushConfigured() || !userIds.length) return
  const db = createAdminClient()
  const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").in("user_id", userIds)
  await Promise.allSettled((subs ?? []).map(async (s) => {
    const r = await sendPush(s, payload)
    if (r === "gone") await db.from("push_subscriptions").delete().eq("id", s.id)
    else if (r === "ok") await db.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).eq("id", s.id)
  }))
}

/** In-app notification (bell) + web push to each user's devices. Never throws. */
export async function notifyUsers(org: Pick<Org, "id" | "name">, userIds: (string | null | undefined)[], note: Note) {
  const ids = [...new Set(userIds.filter((v): v is string => Boolean(v)))]
  if (!ids.length) return
  try {
    await createAdminClient().from("notifications").insert(ids.map((user_id) => ({ org_id: org.id, user_id, kind: note.kind, title: note.title.slice(0, 160), body: note.body?.slice(0, 400) ?? null, href: note.href ?? null })))
    const payload = { title: note.title, body: note.body ?? "", href: note.href ?? "/", tag: `${note.kind}-${org.id}`, org: org.name }
    try { after(() => pushAll(ids, payload)) } catch { await pushAll(ids, payload) }
  } catch (e) {
    console.error("notify failed", e)
  }
}

export async function adminUserIds(orgId: string) {
  const { data } = await createAdminClient().from("memberships").select("user_id").eq("org_id", orgId).in("role", ["owner", "admin"])
  return (data ?? []).map((m) => String(m.user_id))
}

export async function customerUserIds(orgId: string, customerId: string | null | undefined) {
  if (!customerId) return []
  const { data } = await createAdminClient().rpc("customer_user_ids", { p_org: orgId, p_customer: customerId })
  return ((data as string[] | null) ?? []).map(String)
}

export async function notifyAdmins(org: Pick<Org, "id" | "name">, note: Note, exceptUserId?: string) {
  const ids = (await adminUserIds(org.id)).filter((id) => id !== exceptUserId)
  await notifyUsers(org, ids, note)
  if (note.urgent) try { after(() => mailOffice(org.id, ids, note)) } catch { await mailOffice(org.id, ids, note) }
}

/** Fallback for urgent notes: a mail to the office when none of its people get notifications on a phone or computer. */
async function mailOffice(orgId: string, adminIds: string[], note: Note) {
  if (!process.env.RESEND_API_KEY) return
  try {
    if (adminIds.length && pushConfigured()) {
      const { count } = await createAdminClient().from("push_subscriptions").select("id", { count: "exact", head: true }).in("user_id", adminIds)
      if (count) return
    }
    const org = await loadOrgById(orgId)
    if (!org?.office_email) return
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: orgSender(org, "noreply"),
      to: [org.office_email],
      subject: note.title.slice(0, 160),
      text: `${note.body ?? ""}\n\nÅbn her: ${appUrl()}${note.href ?? "/admin"}\n\nDu får denne mail, fordi ingen på kontoret har slået notifikationer til. Slå dem til på klokken i appen, så kommer beskeden direkte på telefonen.\n\n${org.name}`,
    })
    if (error) console.error("[notify] office mail failed", error.message)
  } catch (e) {
    console.error("[notify] office mail failed", e)
  }
}

export async function notifyCustomer(org: Pick<Org, "id" | "name">, customerId: string | null | undefined, note: Note) {
  await notifyUsers(org, await customerUserIds(org.id, customerId), note)
}
