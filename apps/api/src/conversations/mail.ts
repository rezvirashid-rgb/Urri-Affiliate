import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { MailChecks } from '@app/domain'
import { Injectable, UnauthorizedException } from '@nestjs/common'
import { z } from 'zod'

/** An email as read from the provider, in one form for all of them. */
export interface InboundMail extends MailChecks { id: string; from: string; fromName?: string; to: string[]; subject: string; text: string; attachments: number; automatic: boolean }
/** What a service that receives email must offer. Each real one gets its own class. */
export interface MailProvider {
  readonly name: string
  /** Verifies the notification came from the provider and reads it. Throws if it did not. */
  read(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): InboundMail
}

const Mail = z.object({
  id: z.string().min(1).max(300), from: z.string().trim().toLowerCase().pipe(z.email()), fromName: z.string().max(200).optional(), to: z.array(z.string().max(320)).max(100), subject: z.string().max(1000).default(''),
  text: z.string().max(2_000_000).default(''), attachments: z.number().int().min(0).default(0), automatic: z.boolean().default(false), dmarc: z.enum(['pass', 'fail', 'none']).default('none'), dkimDomain: z.string().max(255).optional(),
})

/** A plain signed notification. A small forwarding script can send it for any mail server, and the tests use it in place of a real provider. */
@Injectable()
export class SignedMail implements MailProvider {
  readonly name = 'signed'
  private secret = process.env.INBOUND_SECRET || randomBytes(32).toString('hex')

  sign(body: Buffer | string, at: string): string { return createHmac('sha256', this.secret).update(`${at}.`).update(body).digest('hex') }
  read(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): InboundMail {
    const at = String(headers['x-timestamp'] ?? ''), given = Buffer.from(String(headers['x-signature'] ?? ''), 'hex'), expected = Buffer.from(this.sign(rawBody, at), 'hex')
    // Old notifications are refused, so a copy of one is useless later.
    if (!/^\d+$/.test(at) || Math.abs(Date.now() / 1000 - Number(at)) > 300 || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException('Invalid signature')
    return Mail.parse(JSON.parse(rawBody.toString()))
  }
}

/**
 * Postmark's inbound webhook. Set its address to https://any:THE_SECRET@your-address/webhooks/email/postmark.
 * Postmark does not say whether the sender's domain really sent the message, so it is treated as unproven.
 */
@Injectable()
export class PostmarkMail implements MailProvider {
  readonly name = 'postmark'
  read(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): InboundMail {
    const secret = process.env.INBOUND_SECRET ?? '', sent = Buffer.from(String(headers.authorization ?? '').replace(/^Basic /i, ''), 'base64').toString()
    const given = Buffer.from(sent.slice(sent.indexOf(':') + 1)), expected = Buffer.from(secret)
    if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException('Invalid signature')
    const p = JSON.parse(rawBody.toString())
    const header = (name: string) => String((p.Headers ?? []).find((h: any) => h.Name?.toLowerCase() === name)?.Value ?? '')
    return Mail.parse({
      id: p.MessageID, from: p.FromFull?.Email ?? p.From, fromName: String(p.FromFull?.Name ?? '').slice(0, 200) || undefined,
      to: [...(p.ToFull ?? []), ...(p.CcFull ?? [])].map((x: any) => String(x.Email)).concat(p.OriginalRecipient ? [String(p.OriginalRecipient)] : []),
      subject: p.Subject ?? '', text: p.TextBody ?? '', attachments: (p.Attachments ?? []).length,
      automatic: !!header('auto-submitted') && header('auto-submitted') !== 'no',
    })
  }
}

/** The address people write to, such as hello@example.com. Empty until a receiving service is set up. */
const address = () => process.env.INBOUND_ADDRESS ?? ''
export const receivesMail = (): boolean => address().includes('@')
/** The same address with the conversation's key: hello+key@example.com. */
export const answerAddress = (key: string): string | undefined => (receivesMail() ? address().replace('@', `+${key}@`) : undefined)
export const keyIn = (to: string[]): string | undefined => to.map((a) => /\+([0-9a-f]{32})@/i.exec(a)?.[1]?.toLowerCase()).find(Boolean)
