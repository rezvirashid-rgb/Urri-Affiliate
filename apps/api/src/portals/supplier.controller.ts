import type { Tx } from '@app/db'
import { Controller, Get, HttpCode, Inject, Post } from '@nestjs/common'
import { z } from 'zod'
import { OrdersService } from '../billing/orders.service.ts'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { amount, Audience, bps, currency, Id, Input, Me, optionalText, text } from '../shared/http.ts'
import { Activity, Message, Stage } from './partner.controller.ts'

const Offer = z.object({
  title: text(200), description: text(5000), categoryId: z.uuid(), billing: z.enum(['one_time', 'monthly', 'annual']), currency, pricingModel: z.enum(['net', 'share']),
  netPrice: amount.optional(), listPrice: amount.optional(), totalCommissionBps: bps.optional(), whiteLabelAllowed: z.boolean(), deliveryTerms: optionalText(),
})
const Response = z.object({ canServe: z.boolean(), note: optionalText() })

/** Reads run as the app_supplier database role, which can only open the supplier_api views. */
@Audience('supplier') @Controller('supplier')
export class SupplierController {
  constructor(@Inject(Db) private db: Db, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(LeadsService) private leadsService: LeadsService,
    @Inject(PipelineService) private pipeline: PipelineService, @Inject(OrdersService) private orders: OrdersService) {}
  private read<T>(me: Actor, work: (tx: Tx) => Promise<T>) { return this.db.run({ as: 'supplier', orgId: me.orgId }, work) }

  @Get('home') home(@Me() me: Actor) {
    return this.read(me, async (tx) => ({
      tasks: await tx.rows(`SELECT * FROM supplier_api.tasks ORDER BY due_at`),
      counts: await tx.row(`SELECT (SELECT count(*)::int FROM supplier_api.offers WHERE live) AS live_offers, (SELECT count(*)::int FROM supplier_api.leads WHERE supplier_response = 'pending') AS leads_waiting,
        (SELECT count(*)::int FROM supplier_api.deals WHERE stage_type NOT IN ('won', 'lost')) AS active_deals, (SELECT count(*)::int FROM supplier_api.orders WHERE delivered_at IS NULL AND customer_paid AND status = 'active') AS to_deliver`),
      money: await this.totals(tx),
      events: await tx.rows(`SELECT e.*, d.ref AS deal_ref, d.customer_name FROM supplier_api.events e JOIN supplier_api.deals d ON d.id = e.opportunity_id ORDER BY e.id DESC LIMIT 12`),
    }))
  }
  private totals(tx: Tx) {
    return tx.rows(`SELECT currency, coalesce(sum(amount_minor) FILTER (WHERE status IN ('pending', 'approved')), 0)::bigint AS waiting, coalesce(sum(amount_minor) FILTER (WHERE status IN ('payable', 'processing')), 0)::bigint AS payable,
      coalesce(sum(amount_minor) FILTER (WHERE status IN ('paid', 'clawed_back')), 0)::bigint AS paid, coalesce(sum(amount_minor) FILTER (WHERE status IN ('on_hold', 'disputed')), 0)::bigint AS on_hold FROM supplier_api.earnings GROUP BY currency ORDER BY currency`)
  }

  @Get('offers') offers(@Me() me: Actor) {
    return this.read(me, async (tx) => ({ offers: await tx.rows(`SELECT * FROM supplier_api.offers ORDER BY created_at DESC`), categories: await tx.rows(`SELECT * FROM supplier_api.categories ORDER BY name`) }))
  }
  @Post('offers') submit(@Me() me: Actor, @Input(Offer) b: z.infer<typeof Offer>) { return this.catalogue.submitOffer(me, b) }

  @Get('leads') leads(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM supplier_api.leads ORDER BY submitted_at DESC`)) }
  @Post('leads/:id/response') @HttpCode(204) respond(@Me() me: Actor, @Id() id: string, @Input(Response) b: z.infer<typeof Response>) { return this.leadsService.supplierRespond(me, id, b.canServe, b.note) }

  @Get('deals') deals(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM supplier_api.deals ORDER BY created_at DESC`)) }
  @Get('deals/:id') deal(@Me() me: Actor, @Id() id: string) {
    return this.read(me, async (tx) => ({
      deal: await must(tx.row(`SELECT * FROM supplier_api.deals WHERE id = $1`, [id]), 'Deal'),
      events: await tx.rows(`SELECT * FROM supplier_api.events WHERE opportunity_id = $1 ORDER BY id DESC`, [id]),
      messages: await tx.rows(`SELECT * FROM supplier_api.messages WHERE opportunity_id = $1 ORDER BY created_at`, [id]),
      activities: await tx.rows(`SELECT * FROM supplier_api.activities WHERE opportunity_id = $1 ORDER BY occurred_at DESC`, [id]),
      orders: await tx.rows(`SELECT * FROM supplier_api.orders WHERE opportunity_id = $1 ORDER BY ref`, [id]),
    }))
  }
  @Post('deals/:id/contact') @HttpCode(200) contact(@Me() me: Actor, @Id() id: string) { return this.pipeline.revealContact(me, id) }
  @Post('deals/:id/stage') @HttpCode(204) stage(@Me() me: Actor, @Id() id: string, @Input(Stage) b: z.infer<typeof Stage>) { return this.pipeline.moveStage(me, id, b.to, b.evidence) }
  @Post('deals/:id/activities') @HttpCode(204) activity(@Me() me: Actor, @Id() id: string, @Input(Activity) b: z.infer<typeof Activity>) { return this.pipeline.addActivity(me, id, b) }
  @Post('deals/:id/messages') message(@Me() me: Actor, @Id() id: string, @Input(Message) b: z.infer<typeof Message>) { return this.pipeline.sendMessage(me, id, b.body) }
  @Post('orders/:id/delivered') @HttpCode(204) delivered(@Me() me: Actor, @Id() id: string, @Input(z.object({ note: optionalText() })) b: { note?: string }) { return this.orders.confirmDelivery(me, id, b.note) }

  @Get('money') money(@Me() me: Actor) {
    return this.read(me, async (tx) => ({ totals: await this.totals(tx), items: await tx.rows(`SELECT * FROM supplier_api.earnings ORDER BY created_at DESC, id LIMIT 500`), payouts: await tx.rows(`SELECT * FROM supplier_api.payouts ORDER BY created_at DESC`) }))
  }
}
