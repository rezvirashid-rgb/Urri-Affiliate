import { Controller, Get, HttpCode, Inject, Post } from '@nestjs/common'
import { z } from 'zod'
import { ConversationsService } from '../conversations/conversations.service.ts'
import { MailroomService } from '../conversations/mailroom.service.ts'
import { CrmService } from '../crm/crm.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { Audience, country, Id, Input, Me, optionalText, Query, text, uuid } from '../shared/http.ts'
import { DealMessage, Message } from './partner.controller.ts'

const FromMail = z.object({ product: text(120), companyName: text(200), country, contactName: text(120) })
const Show = z.object({ show: z.enum(['open', 'all']).default('open'), q: z.string().trim().max(100).optional() })
/** The desk answers what nobody else does: customers without a partner, and partners themselves. */
const OURS = `(c.kind = 'team' OR c.partner_org_id IS NULL OR c.partner_org_id = core.house())`

/** The desk's inbox: every conversation, texts held for a check, and emails that could not be placed. */
@Audience('platform') @Controller('desk')
export class MessagesController {
  constructor(@Inject(Db) private db: Db, @Inject(ConversationsService) private talks: ConversationsService, @Inject(MailroomService) private mail: MailroomService, @Inject(CrmService) private crm: CrmService) {}

  @Get('messages') inbox(@Me() me: Actor, @Query(Show) q: z.infer<typeof Show>) {
    return this.db.run({ as: 'system', userId: me.userId }, async (tx) => ({
      conversations: await tx.rows(`SELECT c.*, po.name AS partner_name, c.partner_org_id = core.house() AS direct, m.body, m.sender, m.sender_kind, ${OURS} AND m.sender_kind <> 'platform' AS waiting FROM core.conversation_list c LEFT JOIN core.organizations po ON po.id = c.partner_org_id
        JOIN LATERAL (SELECT coalesce(released_body, body) AS body, sender_name AS sender, sender_kind FROM core.messages WHERE conversation_id = c.id ORDER BY created_at DESC, seq DESC LIMIT 1) m ON true
        WHERE ($1 = 'all' OR ${OURS} AND m.sender_kind <> 'platform') AND ($2::text IS NULL OR concat_ws(' ', c.subject, c.customer_name, c.contact_name, c.contact_email, po.name) ILIKE '%' || replace(replace($2, '%', '\\%'), '_', '\\_') || '%') ORDER BY c.last_at DESC LIMIT 200`, [q.show, q.q ?? null]),
      held: await tx.rows(`SELECT m.id, m.conversation_id, m.sender_kind, m.sender_name AS sender, m.body, m.findings, m.created_at, c.subject, o.name AS sender_org FROM core.messages m JOIN core.conversations c ON c.id = m.conversation_id LEFT JOIN core.organizations o ON o.id = m.org_id WHERE m.status = 'held' ORDER BY m.created_at, m.seq`),
      emails: await tx.rows(`SELECT i.*, c.subject AS conversation, c.kind FROM core.inbound_emails i LEFT JOIN core.conversations c ON c.id = i.conversation_id WHERE i.status = 'waiting' ORDER BY i.created_at`),
    }))
  }
  @Get('messages/:id') async one(@Me() me: Actor, @Id() id: string) {
    const found = await this.db.system(async (tx) => {
      const conversation = await must(tx.row(`SELECT c.*, po.name AS partner_name, c.partner_org_id = core.house() AS direct FROM core.conversation_list c LEFT JOIN core.organizations po ON po.id = c.partner_org_id WHERE c.id = $1`, [id]), 'Conversation')
      return {
        conversation, mailed: await this.talks.mayMail(tx, conversation),
        messages: await tx.rows(`SELECT m.id, m.sender_kind, coalesce(m.sender_name, u.name) AS sender, o.name AS sender_org, m.body, m.released_body, m.status, m.findings, m.via, m.created_at FROM core.messages m LEFT JOIN core.users u ON u.id = m.user_id LEFT JOIN core.organizations o ON o.id = m.org_id WHERE m.conversation_id = $1 ORDER BY m.created_at, m.seq`, [id]),
        products: conversation.kind === 'customer' && !conversation.product_id ? await tx.rows(`SELECT slug, name FROM core.products WHERE status = 'published' ORDER BY name`) : [],
      }
    })
    await this.talks.markRead(id, me.userId)
    return found
  }
  @Post('messages') start(@Me() me: Actor, @Input(z.object({ partnerOrgId: uuid, subject: text(150), body: text(5000) })) b: { partnerOrgId: string; subject: string; body: string }) { return this.talks.start(me, b.partnerOrgId, b.subject, b.body) }
  @Post('messages/:id') answer(@Me() me: Actor, @Id() id: string, @Input(Message) b: z.infer<typeof Message>) { return this.talks.post(me, id, b.body) }
  @Post('messages/:id/enquiry') enquiry(@Id() id: string, @Input(FromMail) b: z.infer<typeof FromMail>) { return this.crm.enquiryFromMail(id, b) }
  @Post('deals/:id/messages') message(@Me() me: Actor, @Id() id: string, @Input(DealMessage) b: z.infer<typeof DealMessage>) { return this.talks.toDeal(me, id, b.to, b.body) }

  @Post('held/:id/release') @HttpCode(204) release(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: optionalText(5000) })) b: { body?: string }) { return this.talks.review(me, id, 'release', b.body) }
  @Post('held/:id/block') @HttpCode(204) block(@Me() me: Actor, @Id() id: string) { return this.talks.review(me, id, 'block') }
  @Post('emails/:id/accept') accept(@Me() me: Actor, @Id() id: string) { return this.mail.accept(me, id) }
  @Post('emails/:id/dismiss') @HttpCode(204) dismiss(@Me() me: Actor, @Id() id: string) { return this.mail.dismiss(me, id) }
}
