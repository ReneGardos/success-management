import { NextResponse } from "next/server"
import { isRateLimited } from "@/lib/backend/rate-limit"

export const dynamic = "force-dynamic"

/** Errors that happen in the browser (white page etc.) are written to the server log so they can be found. */
export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "?"
  if (isRateLimited(`clienterr|${ip}`, 30, 10 * 60 * 1000)) return new NextResponse(null, { status: 204 })
  const text = (await request.text().catch(() => "")).slice(0, 4000)
  console.error("[client-error]", text.replace(/\s+/g, " "))
  return new NextResponse(null, { status: 204 })
}
