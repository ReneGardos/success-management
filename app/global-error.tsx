"use client"

import { useEffect } from "react"

/** Last-resort page instead of a white screen: says what happened and lets the person reload. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    try {
      const body = JSON.stringify({ kind: "global-error", message: error.message?.slice(0, 500), digest: error.digest, stack: error.stack?.slice(0, 2000), url: location.pathname })
      navigator.sendBeacon?.("/api/client-error", body)
    } catch {}
  }, [error])
  return (
    <html lang="da">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", fontFamily: "system-ui, sans-serif", background: "#F6F7F9", color: "#101828", padding: 24, textAlign: "center" }}>
        <div style={{ maxWidth: 360 }}>
          <h1 style={{ fontSize: "1.3rem" }}>Noget gik galt</h1>
          <p style={{ color: "#475467" }}>Siden kunne ikke vises. Prøv igen – virker det stadig ikke, så skriv til os.</p>
          <button onClick={() => { reset(); location.reload() }} style={{ minHeight: 48, padding: "0 22px", borderRadius: 12, border: 0, background: "#101828", color: "#fff", fontWeight: 700, fontSize: "1rem" }}>Genindlæs</button>
        </div>
      </body>
    </html>
  )
}
