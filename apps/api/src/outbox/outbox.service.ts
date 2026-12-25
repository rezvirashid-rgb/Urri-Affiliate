import { sendPush } from './push.ts'
import { sendWhatsApp, whatsappReady } from './whatsapp.ts'
import { createHmac } from 'node:crypto'
import { lookup } from 'node:dns'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { Inject, Injectable } from '@nestjs/common'
import { createTransport, type Transporter } from 'nodemailer'
import { Db, openTask } from '../shared/core.ts'

const MAX_ATTEMPTS = 6

const inside = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) inside.addSubnet(net, bits, 'ipv6')
/** True for addresses inside a private network. Webhooks may never reach those. */
export function isPrivateAddress(ip: string): boolean {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]
  return inside.check(v4 ?? ip, v4 || isIP(ip) === 4 ? 'ipv4' : 'ipv6')
}

/** Sends what the platform has queued. A message is claimed first, so two servers never send it twice. */
@Injectable()
export class OutboxService {
  private mail?: Transporter
  readonly emailReady = !!process.env.SMTP_URL
  constructor(@Inject(Db) private db: Db) { if (process.env.SMTP_URL) this.mail = createTransport(process.env.SMTP_URL) }

  async deliver(): Promise<{ sent: number; failed: number }> {
    // Pushing next_try_at forward is the claim: if this process stops, the message is tried again later.
    const due = await this.db.system((tx) => tx.rows(
      `UPDATE core.outbox SET attempts = attempts + 1, next_try_at = now() + interval '5 minutes' * power(3, attempts)
       WHERE id IN (SELECT id FROM core.outbox WHERE status = 'queued' AND next_try_at <= now() AND (channel IN ('webhook', 'push') OR (channel = 'email' AND $1) OR (channel = 'whatsapp' AND $2)) ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED) RETURNING *`, [this.emailReady, whatsappReady()]))
    const secrets = new Map((await this.db.system((tx) => tx.rows(`SELECT id, secret, active FROM core.webhooks WHERE id = ANY ($1)`, [due.map((m) => m.webhook_id).filter(Boolean)]))).map((w) => [w.id, w]))
    const results = await Promise.all(due.map(async (m) => {
      try {
        if (m.channel === 'email') await this.mail!.sendMail({ from: process.env.MAIL_FROM ?? 'no-reply@localhost', to: m.recipient, replyTo: m.reply_to ?? process.env.INBOUND_ADDRESS, subject: m.subject, text: m.body, ...(m.calendar && { attachments: [{ filename: 'meeting.ics', content: m.calendar, contentType: 'text/calendar; charset=utf-8' }] }) })
        else if (m.channel === 'whatsapp') await sendWhatsApp(m.recipient, m.body)
        else if (m.channel === 'push') { if (await sendPush(m.recipient) === 'gone') await this.db.system((tx) => tx.rows(`DELETE FROM core.push_subscriptions WHERE endpoint = $1`, [m.recipient])) }
        else {
          const hook = secrets.get(m.webhook_id)
          if (!hook?.active) throw new Error('This webhook was turned off')
          await post(m.recipient, m.body, { 'x-event': m.subject, 'x-delivery': m.id, 'x-signature': createHmac('sha256', hook.secret).update(m.body).digest('hex') })
        }
        await this.db.system((tx) => tx.rows(`UPDATE core.outbox SET status = 'sent', sent_at = now(), body = '', calendar = NULL, error = NULL WHERE id = $1`, [m.id]))
        return true
      } catch (e) {
        const last = m.attempts >= MAX_ATTEMPTS
        await this.db.system(async (tx) => {
          await tx.rows(`UPDATE core.outbox SET status = $2, error = $3 WHERE id = $1`, [m.id, last ? 'failed' : 'queued', String((e as Error).message).slice(0, 300)])
          // A task only. A notice by email about email that cannot be sent would go round in circles.
          if (last && m.channel !== 'push') await openTask(tx, { key: `outbox:${m.id}:${Date.now()}`, kind: 'system', title: m.channel === 'email' ? `An email to ${m.recipient} could not be sent` : `A webhook to ${m.recipient} could not be delivered`, dueAt: new Date() })
        })
        return false
      }
    }))
    return { sent: results.filter(Boolean).length, failed: results.filter((r) => !r).length }
  }
}

/** Checks the address at the moment of connecting, so a name cannot be re-pointed inside the network after a check. */
function post(url: string, body: string, headers: Record<string, string>): Promise<void> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && isPrivateAddress(host)) return Promise.reject(new Error('Private addresses are not allowed'))
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: 'POST', timeout: 10_000, headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      lookup: (name, options, done) => lookup(name, { ...options, all: true }, (err, found) => {
        const list = found as unknown as Array<{ address: string; family: number }>
        if (err) return done(err, '', 0)
        if (!list.length || list.some((a) => isPrivateAddress(a.address))) return done(new Error('Private addresses are not allowed'), '', 0)
        if (options.all) return (done as unknown as (e: null, a: typeof list) => void)(null, list)
        done(null, list[0]!.address, list[0]!.family)
      }),
    }, (res) => {
      res.resume()
      // Redirects are not followed.
      const ok = res.statusCode! >= 200 && res.statusCode! < 300
      if (ok) resolve(); else reject(new Error(`The receiver answered ${res.statusCode}`))
    })
    req.on('timeout', () => req.destroy(new Error('The receiver took too long')))
    req.on('error', reject)
    req.end(body)
  })
}
