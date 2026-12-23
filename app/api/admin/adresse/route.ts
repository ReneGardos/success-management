import { NextResponse } from "next/server"
import { requireRoleAction } from "@/lib/auth-guard"
import { createAdminClient } from "@/lib/supabase/admin"
import { isRateLimited } from "@/lib/backend/rate-limit"
import { addressNear, isId, officialAddress, propertyProfile, searchOfficial } from "@/lib/backend/registers"
import { findDuplicates, loadPlaces, nearest } from "@/lib/backend/locations"
import { sameAddress } from "@/lib/address"
import { suggestChecklist } from "@/lib/property"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const say = (message: string, status: number) => NextResponse.json({ ok: false, message }, { status })
const coord = (v: unknown, max: number): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max

/**
 * Address lookups for the office. POST, so neither addresses nor a phone's position end up in web addresses and logs.
 * { q } → suggestions · { lat, lng } → the address nearest to the phone (the position is not stored) · { id } → everything known about one address.
 */
export async function POST(request: Request) {
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) return say("Ugyldig forespørgsel.", 415)
  let org: { id: string }, user: { id: string }
  try { ({ org, user } = await requireRoleAction(["admin"])) } catch (e) { return say(e instanceof Error ? e.message : "Ingen adgang", 403) }
  if (isRateLimited(`adresse|${user.id}`, 300, 10 * 60 * 1000)) return say("Mange opslag på kort tid. Vent lidt, og prøv igen.", 429)
  const b = (await request.json().catch(() => null)) as { q?: unknown; lat?: unknown; lng?: unknown; id?: unknown } | null

  if (typeof b?.q === "string") return NextResponse.json({ ok: true, ...(await searchOfficial(b.q.slice(0, 300))) })
  if (coord(b?.lat, 90) && coord(b?.lng, 180)) {
    const at = { lat: b.lat, lng: b.lng }
    const [found, places] = await Promise.all([addressNear(at.lat, at.lng), loadPlaces(org.id, true)])
    return NextResponse.json({ ok: true, ...found, near: nearest(places, at, 500)[0] ?? null })
  }
  if (isId(b?.id)) {
    const address = await officialAddress(b.id)
    if (!address) return say("Adressen kunne ikke hentes. Prøv igen, eller opret stedet manuelt.", 502)
    const [profile, places, { data: customers }] = await Promise.all([
      propertyProfile(address), loadPlaces(org.id),
      createAdminClient().from("customers").select("id, address").eq("org_id", org.id).not("address", "is", null).limit(1000),
    ])
    const { boundary, label } = profile.ground ?? { boundary: null, label: null }
    return NextResponse.json({
      ok: true, address, property: profile.property, problems: profile.problems, boundary, groundLabel: label,
      duplicates: findDuplicates(places, address).map((p) => ({ id: p.id, name: p.name, active: p.active })),
      near: nearest(places, address, 25000).slice(0, 30),
      customerId: (customers ?? []).find((c) => sameAddress(String(c.address), address.label))?.id ?? null,
      checklist: suggestChecklist(profile.property.building_type?.value),
    })
  }
  return say("Skriv en adresse.", 400)
}
