const prefix = 'errix-shell-v1-'
const cacheName = prefix + '__ERRIX_RELEASE__'
const resources = __ERRIX_RESOURCES__
const scope = new URL(self.registration.scope)
const indexUrl = new URL('index.html', scope).href
const assetUrls = new Set(resources.map(({ path }) => new URL(path, scope).href))

self.addEventListener('install', event => {
  const requests = resources.map(({ path, integrity }) =>
    new Request(new URL(path, scope), { integrity, cache: 'reload' }),
  )
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(requests)))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const previous = await caches.keys()
    await Promise.all(previous.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  const isShell = request.mode === 'navigate' && url.origin === scope.origin &&
    (url.pathname === scope.pathname || url.pathname === new URL(indexUrl).pathname)
  if (!isShell && !assetUrls.has(request.url)) return

  event.respondWith((async () => {
    const cache = await caches.open(cacheName)
    // Manifest assets are integrity-pinned static files. Some hosts emit Vary: Origin,
    // although a module load and its precache request receive the same file.
    return (await cache.match(isShell ? indexUrl : request.url, { ignoreVary: true })) ?? fetch(request)
  })())
})
