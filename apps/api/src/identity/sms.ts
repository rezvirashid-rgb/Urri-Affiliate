/** One way to send a text message, whichever service the server is set to use. */
interface SmsProvider { keys: string[]; send: (to: string, text: string) => Promise<void> }
const env = (k: string) => process.env[k] ?? ''
const base = (real: string) => env('SMS_BASE_URL') || real

async function call(url: string, init: RequestInit, ok: (body: any) => boolean): Promise<void> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
  const body: any = await r.json().catch(() => ({}))
  if (!r.ok || !ok(body)) throw new Error(`The SMS service refused: ${String(body.error_message ?? body.message ?? body.response_code ?? r.status).slice(0, 200)}`)
}

/** The two Bangladeshi request formats follow their published examples as known, and need a real account to confirm. */
export const SMS_PROVIDERS: Record<string, SmsProvider> = {
  sslwireless: {
    keys: ['SSL_SMS_TOKEN', 'SSL_SMS_SID'],
    send: (to, text) => call(`${base('https://smsplus.sslwireless.com')}/api/v3/send-sms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ api_token: env('SSL_SMS_TOKEN'), sid: env('SSL_SMS_SID'), msisdn: to.replace('+', ''), sms: text, csms_id: `${Date.now()}` }) }, (b) => b.status === 'SUCCESS'),
  },
  bulksmsbd: {
    keys: ['BULKSMS_API_KEY', 'BULKSMS_SENDER'],
    send: (to, text) => call(`${base('http://bulksmsbd.net')}/api/smsapi`, { method: 'POST', body: new URLSearchParams({ api_key: env('BULKSMS_API_KEY'), type: 'text', number: to.replace('+', ''), senderid: env('BULKSMS_SENDER'), message: text }) }, (b) => Number(b.response_code) === 202),
  },
  twilio: {
    keys: ['TWILIO_SID', 'TWILIO_TOKEN', 'TWILIO_FROM'],
    send: (to, text) => call(`${base('https://api.twilio.com')}/2010-04-01/Accounts/${env('TWILIO_SID')}/Messages.json`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${env('TWILIO_SID')}:${env('TWILIO_TOKEN')}`).toString('base64')}` }, body: new URLSearchParams({ To: to, From: env('TWILIO_FROM'), Body: text }) }, (b) => !!b.sid),
  },
}
const chosen = () => SMS_PROVIDERS[env('SMS_PROVIDER')]
export const smsReady = () => !!chosen() && chosen()!.keys.every((k) => env(k))

/** A mobile number in full international form. A Bangladeshi number may be typed the local way. */
export function international(phone: string): string | undefined {
  const p = phone.replace(/[\s()-]/g, '')
  if (/^01[3-9]\d{8}$/.test(p)) return `+88${p}`
  if (/^8801[3-9]\d{8}$/.test(p)) return `+${p}`
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : undefined
}
export const sendSms = (to: string, text: string) => chosen()!.send(to, text)
