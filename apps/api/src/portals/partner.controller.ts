import type { Tx } from '@app/db'
import { Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common'
import { z } from 'zod'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { amount, Audience, country, Id, Input, Me, optionalText, text } from '../shared/http.ts'

export const Stage = z.object({ to: text(60), evidence: z.record(z.string(), z.string().max(2000)).default({}) })
export const Activity = z.object({ kind: z.enum(['call', 'email', 'whatsapp', 'meeting', 'demo', 'visit', 'note']), summary: text(), nextStep: optionalText(500), occurredAt: z.iso.datetime({ offset: true }).optional() })
export const Message = z.object({ body: text(5000) })
const Apply = z.object({ agreementVersion: z.number().int(), pitch: optionalText() })
const Lead = z.object({
  productId: z.uuid(), companyName: text(200), country, website: optionalText(200), regNo: optionalText(60), contactName: text(120),
  contactEmail: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email')), contactPhone: optionalText(40), requirement: text(), expectedValue: amount.optional(), consent: z.boolean(),
})

/** Reads run as the app_partner database role, which can only open the partner_api views. */
@Audience('partner') @Controller('partner')
export class PartnerController {
  constructor(@Inject(Db) private db: Db, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(LeadsService) private leadsService: LeadsService, @Inject(PipelineService) private pipeline: PipelineService) {}
  private read<T>(me: Actor, work: (tx: Tx) => Promise<T>) { return this.db.run({ as: 'partner', orgId: me.orgId }, work) }

  @Get('home') home(@Me() me: Actor) {
    return this.read(me, async (tx) => ({
      tasks: await tx.rows(`SELECT * FROM partner_api.tasks ORDER BY due_at`),
      counts: await tx.row(`SELECT (SELECT count(*)::int FROM partner_api.leads WHERE status IN ('submitted', 'info_requested')) AS open_leads, (SELECT count(*)::int FROM partner_api.deals WHERE stage_type NOT IN ('won', 'lost')) AS active_deals,
        (SELECT count(*)::int FROM partner_api.deals WHERE stage_type = 'won') AS won_deals, (SELECT count(*)::int FROM partner_api.products WHERE partnership_status = 'approved') AS products`),
      earnings: await this.totals(tx),
      events: await tx.rows(`SELECT e.*, d.ref AS deal_ref, d.customer_name FROM partner_api.events e JOIN partner_api.deals d ON d.id = e.opportunity_id ORDER BY e.id DESC LIMIT 12`),
    }))
  }
  private totals(tx: Tx) {
    return tx.rows(`SELECT currency, coalesce(sum(amount_minor) FILTER (WHERE status IN ('pending', 'approved')), 0)::bigint AS waiting, coalesce(sum(amount_minor) FILTER (WHERE status IN ('payable', 'processing')), 0)::bigint AS payable,
      coalesce(sum(amount_minor) FILTER (WHERE status IN ('paid', 'clawed_back')), 0)::bigint AS paid, coalesce(sum(amount_minor) FILTER (WHERE status IN ('on_hold', 'disputed')), 0)::bigint AS on_hold FROM partner_api.earnings GROUP BY currency ORDER BY currency`)
  }

  @Get('products') products(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM partner_api.products ORDER BY name`)) }
  @Get('products/:slug') product(@Me() me: Actor, @Param('slug') slug: string) {
    return this.read(me, async (tx) => ({ product: await must(tx.row(`SELECT * FROM partner_api.products WHERE slug = $1`, [slug]), 'Product'), agreement: await tx.row(`SELECT * FROM partner_api.agreement`) }))
  }
  @Post('products/:id/apply') @HttpCode(204) apply(@Me() me: Actor, @Id() id: string, @Input(Apply) b: z.infer<typeof Apply>) { return this.catalogue.apply(me, id, b.agreementVersion, b.pitch) }

  @Get('leads') leads(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM partner_api.leads ORDER BY submitted_at DESC`)) }
  @Post('leads') register(@Me() me: Actor, @Input(Lead) b: z.infer<typeof Lead>) { return this.leadsService.register(me, b) }
  @Post('leads/:id/info') @HttpCode(204) info(@Me() me: Actor, @Id() id: string, @Input(z.object({ requirement: text() })) b: { requirement: string }) { return this.leadsService.addInfo(me, id, b.requirement) }

  @Get('deals') deals(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM partner_api.deals ORDER BY created_at DESC`)) }
  @Get('deals/:id') deal(@Me() me: Actor, @Id() id: string) {
    return this.read(me, async (tx) => ({
      deal: await must(tx.row(`SELECT * FROM partner_api.deals WHERE id = $1`, [id]), 'Deal'),
      events: await tx.rows(`SELECT * FROM partner_api.events WHERE opportunity_id = $1 ORDER BY id DESC`, [id]),
      messages: await tx.rows(`SELECT * FROM partner_api.messages WHERE opportunity_id = $1 ORDER BY created_at`, [id]),
      activities: await tx.rows(`SELECT * FROM partner_api.activities WHERE opportunity_id = $1 ORDER BY occurred_at DESC`, [id]),
      orders: await tx.rows(`SELECT * FROM partner_api.orders WHERE opportunity_id = $1 ORDER BY ref`, [id]),
      earnings: await tx.rows(`SELECT * FROM partner_api.earnings WHERE opportunity_id = $1 ORDER BY created_at DESC`, [id]),
    }))
  }
  @Post('deals/:id/stage') @HttpCode(204) stage(@Me() me: Actor, @Id() id: string, @Input(Stage) b: z.infer<typeof Stage>) { return this.pipeline.moveStage(me, id, b.to, b.evidence) }
  @Post('deals/:id/activities') @HttpCode(204) activity(@Me() me: Actor, @Id() id: string, @Input(Activity) b: z.infer<typeof Activity>) { return this.pipeline.addActivity(me, id, b) }
  @Post('deals/:id/messages') message(@Me() me: Actor, @Id() id: string, @Input(Message) b: z.infer<typeof Message>) { return this.pipeline.sendMessage(me, id, b.body) }

  @Get('earnings') earnings(@Me() me: Actor) {
    return this.read(me, async (tx) => ({ totals: await this.totals(tx), items: await tx.rows(`SELECT * FROM partner_api.earnings ORDER BY created_at DESC, id LIMIT 500`), payouts: await tx.rows(`SELECT * FROM partner_api.payouts ORDER BY created_at DESC`) }))
  }
}
