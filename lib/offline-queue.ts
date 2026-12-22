import type { FinishPayload } from "@/lib/finish"

/**
 * Small on-device queue (IndexedDB) for the field app: check-in, check-out and photos that could not
 * be sent because the phone had no connection. They are sent when the connection is back.
 * Browser only.
 */
export type Pos = { lat: number; lng: number; accuracy: number } | null
export type QueueItem =
  | { type: "checkin"; jobId: string; pos: Pos; at: string }
  | { type: "checkout"; entryId: string; pos: Pos; note: string; done: boolean; km: number; breakMin: number; at: string }
  | { type: "finish"; payload: FinishPayload; pos: Pos; at: string }
  | { type: "photo"; jobId: string; kind: string; caption: string; blob: Blob; at: string }
export type Stored = QueueItem & { id: number }

const DB = "sm-queue"
const STORE = "items"
export const QUEUE_EVENT = "sm-queue-changed"

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = work(tx.objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  }))
}

const changed = () => { try { window.dispatchEvent(new Event(QUEUE_EVENT)) } catch {} }

export async function enqueue(item: QueueItem) {
  await run("readwrite", (s) => s.add(item))
  changed()
}
export async function queued(): Promise<Stored[]> {
  try { return (await run("readonly", (s) => s.getAll())) as Stored[] } catch { return [] }
}
export async function dequeue(id: number) {
  await run("readwrite", (s) => s.delete(id))
  changed()
}

/** True when a failed call looks like "no connection" rather than a real answer from the server. */
export const looksOffline = (e: unknown) => (typeof navigator !== "undefined" && navigator.onLine === false) || e instanceof TypeError || /fetch|network|load failed|connection/i.test(e instanceof Error ? e.message : String(e))

export const clock = (iso: string) => new Date(iso).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" })
