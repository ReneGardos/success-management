const b64ToBytes = (b64: string) => {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

/** Asks for permission and registers this device. Browser only; must be called from a tap. */
export async function turnOnPush(pushKey: string): Promise<"on" | "off" | "denied"> {
  const perm = await Notification.requestPermission()
  if (perm !== "granted") return perm === "denied" ? "denied" : "off"
  const reg = await navigator.serviceWorker.ready
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(pushKey) })
  const r = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub) })
  return r.ok ? "on" : "off"
}
