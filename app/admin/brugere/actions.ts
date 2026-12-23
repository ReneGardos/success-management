"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { appUrl } from "@/lib/org"
import { sendAccountCreatedEmail, sendInviteEmail } from "@/lib/backend/mail"

const roleNames = { customer: "kunde", employee: "medarbejder", admin: "administrator", owner: "ejer" } as const
const roles = ["customer", "employee", "admin", "owner"] as const
const back = "/admin/brugere"
const fail = (message: string): never => redirect(`${back}?fejl=${encodeURIComponent(message)}`)

export async function setRole(formData: FormData) {
  const { user, org, orgRole } = await requireRoleAction(["admin"])
  const id = String(formData.get("id") ?? "")
  const role = String(formData.get("role") ?? "")
  const jobTitle = String(formData.get("job_title") ?? "").trim().slice(0, 80)
  if (!id || !(roles as readonly string[]).includes(role)) return
  if (role === "owner" && orgRole !== "owner") fail("Kun en ejer kan gøre andre til ejer.")
  if (id === user.id && role !== "admin" && role !== "owner") fail("Du kan ikke fjerne din egen admin-adgang.")
  const db = createAdminClient()
  const { data: current } = await db.from("memberships").select("role").eq("org_id", org.id).eq("user_id", id).maybeSingle()
  if (!current) fail("Personen er ikke medlem af virksomheden.")
  if (current!.role === "owner" && orgRole !== "owner") fail("Kun en ejer kan ændre en ejers rolle.")
  const { error } = await db.from("memberships").update({ role, job_title: jobTitle || null }).eq("org_id", org.id).eq("user_id", id)
  if (error) fail(error.message)
  revalidatePath(back)
  redirect(`${back}?gemt=1`)
}

export async function removeMember(formData: FormData) {
  const { user, org, orgRole } = await requireRoleAction(["admin"])
  const id = String(formData.get("id") ?? "")
  if (!id || id === user.id) fail("Du kan ikke fjerne dig selv.")
  const db = createAdminClient()
  const { data: current } = await db.from("memberships").select("role").eq("org_id", org.id).eq("user_id", id).maybeSingle()
  if (current?.role === "owner" && orgRole !== "owner") fail("Kun en ejer kan fjerne en ejer.")
  // Only the membership goes; the login stays if the person belongs to other organizations.
  const { error } = await db.from("memberships").delete().eq("org_id", org.id).eq("user_id", id)
  if (error) fail(error.message)
  revalidatePath(back)
  redirect(`${back}?fjernet=1`)
}

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("Ugyldig email"),
  name: z.string().trim().min(2, "Skriv et navn").max(120),
  phone: z.string().trim().max(40).optional(),
  job_title: z.string().trim().max(80).optional(),
  role: z.enum(["customer", "employee", "admin"]),
})

async function findUserByEmail(email: string) {
  const db = createAdminClient()
  for (let page = 1; page <= 10; page++) {
    const { data } = await db.auth.admin.listUsers({ page, perPage: 1000 })
    const hit = data?.users.find((u) => u.email?.toLowerCase() === email)
    if (hit) return hit
    if (!data || data.users.length < 1000) return null
  }
  return null
}

export async function inviteUser(formData: FormData) {
  const { org, user, orgRole } = await requireRoleAction(["admin"])
  const parsed = inviteSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) fail(parsed.error!.issues[0]?.message ?? "Tjek felterne")
  const { email, name, phone, role, job_title } = parsed.data!
  const db = createAdminClient()
  const next = role === "employee" ? "/medarbejder" : role === "admin" ? "/admin" : "/kunde"

  const existing = await findUserByEmail(email)
  let userId: string
  let link: string
  if (existing) {
    // Same login across organizations: just add a membership and tell them.
    userId = existing.id
    // Inviting somebody again must not be a way around the rules for changing roles.
    const { data: current } = await db.from("memberships").select("role").eq("org_id", org.id).eq("user_id", userId).maybeSingle()
    if (current && userId === user.id) fail("Du er allerede medlem.")
    if (current?.role === "owner" && orgRole !== "owner") fail("Kun en ejer kan ændre en ejers rolle.")
    link = `${appUrl()}/auth/login?next=${encodeURIComponent(`/vaelg-virksomhed?org=${org.id}&next=${next}`)}`
  } else {
    // Generate the link ourselves and send it via Resend in the organization's branding.
    const { data, error } = await db.auth.admin.generateLink({ type: "invite", email, options: { data: { full_name: name } } })
    if (error || !data.user || !data.properties?.hashed_token) fail(`Invitationen blev ikke oprettet: ${error?.message ?? "ukendt fejl"}`)
    userId = data!.user!.id
    link = `${appUrl()}/auth/confirm?token_hash=${data!.properties!.hashed_token}&type=invite&next=${encodeURIComponent(`/auth/set-password?next=${encodeURIComponent(`/vaelg-virksomhed?org=${org.id}&next=${next}`)}`)}`
    await db.from("profiles").upsert({ id: userId, full_name: name, phone: phone || null, last_org_id: org.id }, { onConflict: "id" })
  }

  const { error: memberError } = await db.from("memberships").upsert({ org_id: org.id, user_id: userId, role, job_title: job_title || null }, { onConflict: "org_id,user_id" })
  if (memberError) fail(memberError.message)

  try {
    await sendInviteEmail(org, email, name, roleNames[role], link, Boolean(existing))
  } catch (sendError) {
    fail(`${sendError instanceof Error ? sendError.message : "Invitationen blev ikke sendt"} (personen er tilføjet – prøv at sende igen senere).`)
  }
  revalidatePath(back)
  redirect(`${back}?inviteret=${encodeURIComponent(email)}`)
}

const createSchema = inviteSchema.extend({
  password: z.string().min(8, "Adgangskoden skal være mindst 8 tegn").max(72, "Adgangskoden må højst være 72 tegn"),
  send_mail: z.string().optional(),
})

/** Creates a login directly with a password the admin chooses, so the person can sign in at once. */
export async function createUser(formData: FormData) {
  const { org } = await requireRoleAction(["admin"])
  const parsed = createSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) fail(parsed.error!.issues[0]?.message ?? "Tjek felterne")
  const { email, name, phone, role, job_title, password, send_mail } = parsed.data!
  const db = createAdminClient()
  const next = role === "employee" ? "/medarbejder" : role === "admin" ? "/admin" : "/kunde"

  const existing = await findUserByEmail(email)
  let userId: string
  let passwordSet = true
  if (existing) {
    userId = existing.id
    const { data: memberships } = await db.from("memberships").select("org_id").eq("user_id", userId)
    if (memberships?.some((m) => m.org_id === org.id)) fail(`${email} er allerede bruger hos ${org.name}. Ret rollen i listen herunder.`)
    const otherOrgs = (memberships ?? []).filter((m) => m.org_id !== org.id).length
    if (!existing.last_sign_in_at && otherOrgs === 0) {
      // Invited but never signed in (e.g. the invitation mail never arrived): give the login the chosen password.
      const { error } = await db.auth.admin.updateUserById(userId, { password, email_confirm: true })
      if (error) fail(`Adgangskoden blev ikke sat: ${error.message}`)
    } else {
      // A login that is in use, or belongs to another organization, keeps its own password.
      passwordSet = false
    }
  } else {
    const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } })
    if (error || !data.user) fail(`Brugeren blev ikke oprettet: ${error?.message ?? "ukendt fejl"}`)
    userId = data!.user!.id
  }

  if (passwordSet) {
    const { error: profileError } = await db.from("profiles").upsert({ id: userId, full_name: name, phone: phone || null, last_org_id: org.id }, { onConflict: "id" })
    if (profileError) fail(profileError.message)
  }
  const { error: memberError } = await db.from("memberships").upsert({ org_id: org.id, user_id: userId, role, job_title: job_title || null }, { onConflict: "org_id,user_id" })
  if (memberError) fail(memberError.message)

  let mailNote = ""
  if (send_mail) {
    const link = `${appUrl()}/auth/login?next=${encodeURIComponent(`/vaelg-virksomhed?org=${org.id}&next=${next}`)}`
    try {
      if (passwordSet) await sendAccountCreatedEmail(org, email, name, roleNames[role], link)
      else await sendInviteEmail(org, email, name, roleNames[role], link, true)
    } catch (sendError) {
      mailNote = sendError instanceof Error ? sendError.message : "Mailen blev ikke sendt"
    }
  }
  revalidatePath(back)
  const params = new URLSearchParams({ oprettet: email })
  if (!passwordSet) params.set("eksisterende", "1")
  if (mailNote) params.set("mailfejl", mailNote)
  redirect(`${back}?${params}`)
}
