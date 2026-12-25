import type { Row, Tx } from '@app/db'
import { addBusinessDays, newText, senderProven } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { type Actor, Clock, closeTask, Db, must, openTask, recordEvent, RuleError } from '../shared/core.ts'
import { ConversationsService } from './conversations.service.ts'
import { type InboundMail, keyIn, type MailProvider } from './mail.ts'
import { limit } from '../shared/limits.ts'

/** Puts arriving email where it belongs. Whatever is not certain waits for the desk instead of being posted or lost. */
@Injectable()
export class MailroomService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(ConversationsService) private talks: ConversationsService) {}

  async receive(provider: MailProvider, rawBody: Buffer, headers: Record<string, string | string[] | undefined>): Promise<{ result: string }> {
    const mail = provider.read(rawBody, headers)
    const text = [newText(mail.text).slice(0, 10_000), mail.attachments ? `(${mail.attachments} attached ${mail.attachments === 1 ? 'file was' : 'files were'} not taken over.)` : ''].filter(Boolean).join('\n\n')
    return this.db.system(async (tx) => {
      const row = await tx.row(`INSERT INTO core.inbound_emails (provider, provider_id, from_email, from_name, subject, body, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, 'waiting', $7) ON CONFLICT DO NOTHING RETURNING *`,
        [provider.name, mail.id, mail.from, mail.fromName ?? null, mail.subject.slice(0, 200) || 'No subject', text, this.clock.now()])
      if (!row) return { result: 'duplicate' }
      const done = await this.sort(tx, mail, row)
      await tx.rows(`UPDATE core.inbound_emails SET status = $2, reason = $3, conversation_id = $4 WHERE id = $1`, [row.id, done.status, done.reason ?? null, done.conversationId ?? null])
      if (done.status === 'waiting') await openTask(tx, { key: `mail:${row.id}`, kind: 'review_message', title: `Check an email from ${mail.from}`, dueAt: addBusinessDays(this.clock.now(), 1, 'BD') })
      return { result: done.status }
    })
  }

  private async sort(tx: Tx, mail: InboundMail, row: Row): Promise<{ status: 'posted' | 'waiting' | 'ignored'; reason?: string; conversationId?: string }> {
    // Out-of-office answers would otherwise bounce between two machines for ever.
    if (mail.automatic) return { status: 'ignored', reason: 'Automatic answer' }
    const key = keyIn(mail.to), c = key ? await tx.row(`SELECT * FROM core.conversations WHERE mail_key = $1 FOR UPDATE`, [key]) : undefined
    const wait = (reason: string) => ({ status: 'waiting' as const, reason, conversationId: c?.id as string | undefined })
    if (!senderProven(mail.from, mail)) return wait('We could not prove who sent this')
    if (!row.body) return wait('No new text found')
    try { await limit(`mail:${mail.from}`, 30, 60) } catch { return wait('Many emails from this address within an hour') }
    try {
      if (key) {
        if (!c) return wait('The conversation was not found')
        const who = await this.talks.writer(tx, c, mail.from, mail.fromName)
        if (!who) return wait('The sender does not take part in this conversation')
        await this.talks.add(tx, who, c, row.body, { via: 'email' })
        return { status: 'posted', conversationId: c.id }
      }
      const staff = await this.talks.colleague(tx, mail.from)
      if (staff?.kind === 'platform') return wait('From your own team, without a conversation')
      if (staff) {
        const talk = await this.talks.open(tx, { kind: 'team', subject: row.subject, partnerOrgId: staff.orgId })
        await this.talks.add(tx, staff, talk, row.body, { via: 'email' })
        return { status: 'posted', conversationId: talk.id }
      }
      return { status: 'posted', conversationId: await this.fromCustomer(tx, row) }
    } catch (e) {
      if (e instanceof RuleError) return wait((e.getResponse() as { message: string }).message)
      throw e
    }
  }

  /** Someone who has one conversation with us continues it. Anyone else starts a new one, which the desk turns into an enquiry. */
  private async fromCustomer(tx: Tx, row: Row): Promise<string> {
    const known = await tx.rows(`SELECT * FROM core.conversations WHERE kind = 'customer' AND contact_email = $1 ORDER BY last_at DESC LIMIT 2 FOR UPDATE`, [row.from_email])
    const name = known[0]?.contact_name ?? row.from_name ?? row.from_email
    const c = known.length === 1 ? known[0]! : await this.talks.open(tx, { kind: 'customer', subject: row.subject, contactName: name, contactEmail: row.from_email })
    await this.talks.add(tx, await must(this.talks.writer(tx, c, row.from_email, name) as Promise<any>, 'Sender'), c, row.body, { via: 'email' })
    return c.id
  }

  /** The desk looked at a waiting email and vouches for it. */
  async accept(me: Actor, id: string): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      const row = await this.waiting(tx, id)
      if (!row.body) throw new RuleError('There is no text to post')
      const c = row.conversation_id ? await must(tx.row(`SELECT * FROM core.conversations WHERE id = $1 FOR UPDATE`, [row.conversation_id]), 'Conversation') : undefined
      if (c?.kind === 'team') throw new RuleError('Only the partner and your team write here. Answer the sender yourself.')
      if (c) await this.talks.add(tx, { kind: 'customer', name: row.from_name ?? row.from_email, email: row.from_email }, c, row.body, { via: 'email' })
      const conversationId = c?.id ?? await this.fromCustomer(tx, row)
      await this.close(tx, me, row, 'posted', conversationId)
      return { id: conversationId }
    })
  }
  async dismiss(me: Actor, id: string): Promise<void> { await this.db.system(async (tx) => this.close(tx, me, await this.waiting(tx, id), 'ignored')) }
  private async waiting(tx: Tx, id: string): Promise<Row> {
    const row = await must(tx.row(`SELECT * FROM core.inbound_emails WHERE id = $1 FOR UPDATE`, [id]), 'Email')
    if (row.status !== 'waiting') throw new RuleError('This email has already been handled')
    return row
  }
  private async close(tx: Tx, me: Actor, row: Row, status: string, conversationId?: string): Promise<void> {
    await tx.rows(`UPDATE core.inbound_emails SET status = $2, decided_by = $3, conversation_id = coalesce($4, conversation_id) WHERE id = $1`, [row.id, status, me.userId, conversationId ?? null])
    await closeTask(tx, `mail:${row.id}`)
    await recordEvent(tx, me, { type: `email.${status === 'posted' ? 'accepted' : 'dismissed'}`, subject: ['inbound_email', row.id], summary: status === 'posted' ? 'Waiting email accepted' : 'Waiting email dismissed' })
  }
}
