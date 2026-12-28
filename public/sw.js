// Keeps the app's built files for speed and one offline page. Pages and data are private: they are never stored here.

const CACHE = 'static-v1'
const LOGO = '/icons/icon-192.png'
const KEPT = ['/offline.html', LOGO]
const MOST = 80

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(KEPT)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

/** Built files have a hash in their name, so a stored one is always right. The oldest go when there are many. */
async function asset(request) {
  const cache = await caches.open(CACHE)
  const kept = await cache.match(request)
  if (kept) return kept
  const response = await fetch(request)
  if (response.ok) {
    await cache.put(request, response.clone())
    const assets = (await cache.keys()).filter((key) => new URL(key.url).pathname.startsWith('/assets/'))
    await Promise.all(assets.slice(0, Math.max(0, assets.length - MOST)).map((key) => cache.delete(key)))
  }
  return response
}

/** The logo is shown at once from the store, also on the offline page, and refreshed for the next time. */
async function logo(request) {
  const cache = await caches.open(CACHE)
  const fresh = fetch(request).then(async (response) => {
    if (response.ok) await cache.put(request, response.clone())
    return response
  })
  const kept = await cache.match(request)
  if (kept === undefined) return fresh
  fresh.catch(() => {})
  return kept
}

async function page(request) {
  try {
    return await fetch(request, { signal: AbortSignal.timeout(8000) })
  } catch {
    return (await caches.match('/offline.html')) ?? Response.error()
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/assets/')) event.respondWith(asset(request))
  else if (url.pathname === LOGO) event.respondWith(logo(request))
  else if (request.mode === 'navigate') event.respondWith(page(request))
})

// Safari shows these messages itself. Other browsers come here.
self.addEventListener('push', (event) => {
  let notice
  try {
    notice = event.data.json().notification
  } catch {
    // A browser wants something shown for every message, even one that can't be read.
  }
  const { title = 'Something new', body = '', navigate = '/', tag } = notice ?? {}
  event.waitUntil(self.registration.showNotification(title, { body, tag, icon: LOGO, badge: '/icons/badge-96.png', data: { navigate } }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.navigate ?? '/', self.location.origin)
  if (target.origin !== self.location.origin) return
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: 'window' })
      if (open === undefined) return self.clients.openWindow(target.href)
      await open.focus()
      return open.navigate(target.href)
    })(),
  )
})
