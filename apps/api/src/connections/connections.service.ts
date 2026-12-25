import { googleReady } from '../identity/google.ts'
import { Inject, Injectable } from '@nestjs/common'
import { createTransport } from 'nodemailer'
import { international, sendSms, smsReady } from '../identity/sms.ts'
import { getObject, pingScanner, putObject, removeObject, scanner, storageReady } from '../files/storage.ts'
import { Clock, Db, NotFound, RuleError } from '../shared/core.ts'

interface Connection {
  name: string
  does: string
  provider: string
  /** The server settings that switch it on. Their values are never shown. */
  keys: string[]
  steps: string
  on: () => boolean
  test: (me: { email: string; phone: string | null }) => Promise<string>
}
const set = (...keys: string[]) => keys.every((k) => !!process.env[k])

export const CONNECTIONS: Record<string, Connection> = {
  email: {
    name: 'Sending email', does: 'Invitations, notices and customer emails leave the platform.', provider: 'Any mail server. Recommended: Amazon SES, Brevo or Postmark',
    keys: ['SMTP_URL', 'MAIL_FROM'], steps: 'Open an account, verify your domain (SPF, DKIM and DMARC records), then set the SMTP address and the sender.',
    on: () => set('SMTP_URL'),
    test: async ({ email: to }) => { await createTransport(process.env.SMTP_URL!).sendMail({ from: process.env.MAIL_FROM ?? 'no-reply@localhost', to, subject: 'Test from your platform', text: 'Email sending works. Check that this did not land in spam.' }); return `Sent to ${to}` },
  },
  inbound: {
    name: 'Receiving email', does: 'A customer’s reply appears in Messages.', provider: 'Postmark, or Amazon SES with a small forwarder',
    keys: ['INBOUND_ADDRESS', 'INBOUND_SECRET'], steps: 'Choose the address people reply to, and have the service post each message to /webhooks/email with the signature.',
    on: () => set('INBOUND_ADDRESS', 'INBOUND_SECRET'),
    test: async () => 'Settings are present. Reply to a test conversation to confirm messages arrive.',
  },
  sms: {
    name: 'Text messages', does: 'People verify their mobile number with a code.', provider: 'Bangladesh: SSL Wireless, or BulkSMSBD. Elsewhere: Twilio',
    keys: ['SMS_PROVIDER (sslwireless, bulksmsbd or twilio)', 'SSL_SMS_TOKEN and SSL_SMS_SID', 'BULKSMS_API_KEY and BULKSMS_SENDER', 'TWILIO_SID, TWILIO_TOKEN and TWILIO_FROM'],
    steps: 'Open the account and register your sender name (in Bangladesh it needs the regulator’s approval). Set the provider and its two or three settings. The two Bangladeshi request formats must be confirmed with a real account.',
    on: smsReady,
    test: async ({ phone }) => { const to = international(phone ?? ''); if (!to) throw new Error('Save your own mobile number on your profile first'); await sendSms(to, 'Test from your platform: text messages work.'); return `Sent to ${to}` },
  },
  google: {
    name: 'Google sign-in', does: 'People sign in with their Google account.', provider: 'Google',
    keys: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], steps: 'In Google Cloud, create an OAuth web client and add your address followed by /auth/google/callback as a redirect address.',
    on: googleReady,
    test: async () => 'Settings are present. Press “Sign in with Google” in a private window to confirm.',
  },
  storage: {
    name: 'File storage', does: 'Uploaded files are kept outside the database.', provider: 'Any S3-compatible storage: AWS S3, Cloudflare R2 or one in Bangladesh',
    keys: ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_REGION'], steps: 'Create a private bucket and a key that can read and write only that bucket.',
    on: storageReady,
    test: async () => { const body = Buffer.from('connection test'); await putObject('connection-test', body); const back = await getObject('connection-test'); await removeObject('connection-test'); if (!back.equals(body)) throw new Error('What came back differs from what was sent'); return 'A file was written, read and removed' },
  },
  scanner: {
    name: 'Virus check', does: 'Uploads with a virus are refused. While the scanner is down, uploads are refused.', provider: 'ClamAV, on our own server (free)',
    keys: ['CLAMAV_ADDRESS'], steps: 'Run ClamAV beside the platform and set its address, for example localhost:3310.',
    on: () => !!scanner(),
    test: async () => { await pingScanner(); return 'The scanner answered' },
  },
}

@Injectable()
export class ConnectionsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  async list(): Promise<unknown[]> {
    const last = new Map((await this.db.system((tx) => tx.rows(`SELECT * FROM core.connection_checks`))).map((r) => [r.id, r]))
    return Object.entries(CONNECTIONS).map(([id, c]) => {
      const check = last.get(id), on = c.on()
      const state = !on ? 'ready' : !check ? 'not_tested' : check.ok ? 'connected' : 'failing'
      return { id, name: c.name, does: c.does, provider: c.provider, keys: c.keys, steps: c.steps, state, checkedAt: check?.checked_at, detail: on ? check?.detail : undefined }
    })
  }

  async test(id: string, to: { email: string; phone: string | null }): Promise<{ text: string }> {
    const c = CONNECTIONS[id]
    if (!c) throw new NotFound('Connection')
    if (!c.on()) throw new RuleError(`Set ${c.keys.join(', ')} on the server first`)
    // The provider's own words help to fix it. No key is part of them.
    const result = await c.test(to).then((detail) => ({ ok: true, detail }), (e: Error) => ({ ok: false, detail: e.message.slice(0, 300) }))
    await this.db.system((tx) => tx.rows(`INSERT INTO core.connection_checks (id, ok, detail, checked_at) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO UPDATE SET ok = excluded.ok, detail = excluded.detail, checked_at = excluded.checked_at`, [id, result.ok, result.detail, this.clock.now()]))
    if (!result.ok) throw new RuleError(`The test failed: ${result.detail}`)
    return { text: result.detail }
  }
}
