"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

/** Keeps a page that is left open up to date. Only runs while it is visible and nobody is typing. */
export default function AutoRefresh({ minutes = 5 }: { minutes?: number }) {
  const router = useRouter()
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible" && !document.activeElement?.matches("input, textarea, select")) router.refresh() }, minutes * 60000)
    return () => clearInterval(t)
  }, [router, minutes])
  return null
}
