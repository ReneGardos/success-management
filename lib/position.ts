/** Reads the phone's position. Browser only. Shared by check-in, check-out and QR check-in. */
export type Fix = { lat: number; lng: number; accuracy: number }
export type PositionResult = { pos: Fix | null; problem: "denied" | "unavailable" | null }

const toFix = (p: GeolocationPosition): Fix => ({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy })

/**
 * The first answer from a phone is often a rough one (Wi-Fi/mast, 100 m or more). This keeps listening for a
 * few seconds and returns the most accurate reading: at once when it is within `good` metres, after `settleMs`
 * when it is `ok`, and otherwise the best there is after `maxMs`. Falls back to a rough position indoors.
 */
export function bestPosition({ good = 25, ok = 65, settleMs = 4000, maxMs = 12000 } = {}): Promise<PositionResult> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({ pos: null, problem: "unavailable" })
    let best: Fix | null = null
    let finished = false
    let watch = 0
    const timers: ReturnType<typeof setTimeout>[] = []
    const finish = (r: PositionResult) => {
      if (finished) return
      finished = true
      navigator.geolocation.clearWatch(watch)
      timers.forEach(clearTimeout)
      resolve(r)
    }
    const rough = () => {
      if (finished) return
      if (best) return finish({ pos: best, problem: null })
      navigator.geolocation.getCurrentPosition(
        (p) => finish({ pos: toFix(p), problem: null }),
        (e) => finish({ pos: null, problem: e.code === e.PERMISSION_DENIED ? "denied" : "unavailable" }),
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 },
      )
    }
    timers.push(setTimeout(() => { if (best && best.accuracy <= ok) finish({ pos: best, problem: null }) }, settleMs))
    timers.push(setTimeout(rough, maxMs))
    const started = Date.now()
    watch = navigator.geolocation.watchPosition(
      (p) => {
        const f = toFix(p)
        if (!best || f.accuracy < best.accuracy) best = f
        if (best.accuracy <= good || (best.accuracy <= ok && Date.now() - started >= settleMs)) finish({ pos: best, problem: null })
      },
      (e) => {
        if (e.code === e.PERMISSION_DENIED) finish({ pos: null, problem: "denied" })
        else rough()
      },
      { enableHighAccuracy: true, timeout: maxMs, maximumAge: 10000 },
    )
  })
}
