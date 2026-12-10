/* Success Management service worker: push notifications + offline fallback. */
const CACHE = "sm-v3"
const PAGES = "sm-pages-v2" // last-seen employee pages, so the app opens without a connection
const ASSETS = "sm-assets-v2" // built JS/CSS (file names change on every release)
const OFFLINE = "/offline.html"
const KEEP = [CACHE, PAGES, ASSETS]

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, "/favicon-192.png"])).then(() => self.skipWaiting()))
})

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

const isEmployeePage = (url) => url.origin === self.location.origin && url.pathname.startsWith("/medarbejder")

self.addEventListener("fetch", (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  // Signing out (a POST) or reaching the login page: forget every saved page on this phone.
  if (req.mode === "navigate" && (url.pathname.startsWith("/auth/") || url.pathname === "/login")) {
    event.waitUntil(caches.delete(PAGES))
    return
  }
  if (req.method !== "GET") return

  // Built files: always from the network; a copy is kept only for opening the employee app without a connection.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(fetch(req).then((res) => {
      if (res.ok && res.type === "basic") { const copy = res.clone(); caches.open(ASSETS).then((c) => c.put(req, copy)).catch(() => {}) }
      return res
    }).catch(async () => (await caches.match(req)) || Response.error()))
    return
  }

  if (req.mode !== "navigate") return

  // Employee pages: always live from the network; the last version is kept for when there is no connection.
  if (isEmployeePage(url)) {
    event.respondWith(fetch(req).then((res) => {
      if (res.ok && !res.redirected && res.type === "basic") {
        const copy = res.clone()
        caches.open(PAGES).then((c) => c.put(url.pathname + url.search, copy)).catch(() => {})
      }
      return res
    }).catch(async () => {
      const c = await caches.open(PAGES)
      return (await c.match(url.pathname + url.search)) || (await c.match(url.pathname)) || (await c.match("/medarbejder")) || (await caches.match(OFFLINE)) || Response.error()
    }))
    return
  }

  event.respondWith(fetch(req).catch(async () => (await caches.match(OFFLINE)) || Response.error()))
})

self.addEventListener("push", (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { title: event.data ? event.data.text() : "Ny besked" } }
  const title = data.title || "Success Management"
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || "",
    icon: "/favicon-192.png",
    badge: "/favicon-48.png",
    tag: data.tag,
    renotify: Boolean(data.tag),
    data: { href: data.href || "/" },
  }))
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const href = new URL((event.notification.data && event.notification.data.href) || "/", self.location.origin).href
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.location.origin) && "focus" in c) { c.navigate(href); return c.focus() }
    return self.clients.openWindow(href)
  }))
})
