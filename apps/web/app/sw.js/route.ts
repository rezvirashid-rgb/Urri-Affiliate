/** Shows an alert when a push arrives and opens the page it is about. The words are fetched here, signed in, so none pass through the push service. */
const WORKER = `
self.addEventListener('push', (event) => event.waitUntil((async () => {
  const sub = await self.registration.pushManager.getSubscription()
  let note = { title: 'You have a new notice', path: '/' }
  try {
    const r = await fetch('/push/latest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub && sub.endpoint }) })
    if (r.ok) note = await r.json()
  } catch (e) {}
  await self.registration.showNotification(note.title, { icon: '/apple-icon.png', data: { path: note.path } })
})()))
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = String((event.notification.data && event.notification.data.path) || '/')
  event.waitUntil(clients.openWindow(path.startsWith('/') && !path.startsWith('//') ? path : '/'))
})
`
export const GET = () => new Response(WORKER, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' } })
