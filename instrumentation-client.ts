// Sends errors from the browser to /api/client-error so a white page shows up in the server log.
function report(kind: string, message: string, stack?: string) {
  try {
    const body = JSON.stringify({ kind, message: String(message).slice(0, 500), stack: String(stack ?? "").slice(0, 2000), url: location.pathname, ua: navigator.userAgent.slice(0, 200), sw: Boolean(navigator.serviceWorker?.controller) })
    if (!navigator.sendBeacon?.("/api/client-error", body)) fetch("/api/client-error", { method: "POST", body, keepalive: true }).catch(() => {})
  } catch {}
}

if (typeof window !== "undefined") {
  window.addEventListener("error", (e) => report("error", e.message || String(e.error), e.error?.stack))
  window.addEventListener("unhandledrejection", (e) => report("rejection", e.reason?.message ?? String(e.reason), e.reason?.stack))
}
