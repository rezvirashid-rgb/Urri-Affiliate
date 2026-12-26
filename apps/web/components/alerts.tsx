'use client'
import { useEffect, useState } from 'react'

const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/** Switches alerts on or off for this browser only. */
export function Alerts({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<'checking' | 'unsupported' | 'off' | 'on' | 'refused'>('checking'), [error, setError] = useState('')
  const tell = async (action: string, endpoint: string) => {
    const r = await fetch(`/push/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint }) })
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? 'That did not work. Try again.')
  }
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return setState('unsupported')
    navigator.serviceWorker.getRegistration('/sw.js').then(async (r) => setState((await r?.pushManager.getSubscription()) ? 'on' : 'off'), () => setState('unsupported'))
  }, [])
  const on = async () => {
    setError('')
    try {
      if ((await Notification.requestPermission()) !== 'granted') return setState('refused')
      const registration = await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
      const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) })
      await tell('subscribe', sub.endpoint)
      setState('on')
    } catch (e) { setError((e as Error).message) }
  }
  const off = async () => {
    const sub = await (await navigator.serviceWorker.getRegistration('/sw.js'))?.pushManager.getSubscription()
    if (sub) { await tell('unsubscribe', sub.endpoint).catch(() => null); await sub.unsubscribe() }
    setState('off')
  }
  return <section><h2>Alerts on this device</h2>
    <p className="muted">{state === 'unsupported' ? 'This browser cannot show alerts. On an iPhone, add this site to the home screen first.' : state === 'refused' ? 'Alerts are blocked in this browser’s settings.' : 'Get the same notices as the bell, even when the platform is closed. To add it to your phone, use “Add to home screen” in the browser menu.'}</p>
    {state === 'off' && <button type="button" className="button quiet" onClick={on}>Turn alerts on</button>}
    {state === 'on' && <button type="button" className="button quiet" onClick={off}>Turn alerts off</button>}
    <p role="status" className="said error">{error}</p>
  </section>
}
