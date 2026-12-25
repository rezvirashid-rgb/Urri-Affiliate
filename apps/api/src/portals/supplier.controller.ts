import type { Tx } from '@app/db'
import { matchPartner } from '@app/domain'
import { Controller, Delete, Get, HttpCode, Inject, Post } from '@nestjs/common'
import { z } from 'zod'
import { Upload } from '../account/account.controller.ts'
import { OrdersService } from '../billing/orders.service.ts'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { CONTENT_KINDS, EnablementService } from '../catalogue/enablement.service.ts'
import { ListingService } from '../catalogue/listing.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { amount, Audience, bps, Can, currency, Id, Input, link, Me, optionalText, tags, text, uuid } from '../shared/http.ts'
import { Activity, Message, Stage } from './partner.controller.ts'

const Offer = z.object({
  title: text(200), description: text(5000), categoryId: z.uuid(), billing: z.enum(['one_time', 'monthly', 'annual']), currency, pricingModel: z.enum(['net', 'share']),
  netPrice: amount.optional(), listPrice: amount.optional(), totalCommissionBps: bps.optional(), whiteLabelAllowed: z.boolean(), deliveryTerms: optionalText(),
  details: z.object({ features: tags.optional(), problems: optionalText(), requirements: optionalText(), support: optionalText(), industries: tags.optional(), segments: tags.optional(), countries: tags.optional(), targetCustomers: optionalText(), onboarding: tags.optional() }).prefault({}),
})
export const Content = z.object({ kind: z.enum(CONTENT_KINDS), title: text(200), body: optionalText(20_000), link: link.optional(), industry: optionalText(60), file: Upload.optional() })
const Response = z.object({ canServe: z.boolean(), note: optionalText() })

/** Reads run as the app_supplier database role, which can only open the supplier_api views. */
@Audience('supplier') @Controller('supplier')
export class SupplierController {
  constructor(@Inject(Db) private db: Db, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(LeadsService) private leadsService: LeadsService,
    @Inject(PipelineService) private pipeline: PipelineService, @Inject(OrdersService) private orders: OrdersService, @Inject(EnablementService) private enablement: EnablementService, @Inject(ListingService) private listing: ListingService) {}
  private read<T>(me: Actor, work: (tx: Tx) => Promise<T>) { return this.db.run({ as: 'supplier', orgId: me.orgId, userId: me.userId }, work) }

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
  @Post('offers') @Can('catalogue') submit(@Me() me: Actor, @Input(Offer) b: z.infer<typeof Offer>) { return this.catalogue.submitOffer(me, b) }

  @Get('content') content(@Me() me: Actor) {
    return this.read(me, async (tx) => ({ content: await tx.rows(`SELECT * FROM supplier_api.content ORDER BY created_at DESC`), offers: await tx.rows(`SELECT id, ref, title FROM supplier_api.offers WHERE status = 'approved' ORDER BY title`) }))
  }
  @Post('offers/:id/content') @Can('catalogue') addContent(@Me() me: Actor, @Id() id: string, @Input(Content) b: z.infer<typeof Content>) { return this.enablement.submitContent(me, id, b) }
  @Delete('content/:id') @Can('catalogue') @HttpCode(204) retire(@Me() me: Actor, @Id() id: string) { return this.enablement.retireContent(me, id) }

  @Get('demos') demos(@Me() me: Actor) {
    return this.read(me, async (tx) => ({ demos: await tx.rows(`SELECT * FROM supplier_api.demos ORDER BY status IN ('completed', 'cancelled', 'no_show'), coalesce(starts_at, created_at) LIMIT 200`), slots: await tx.rows(`SELECT * FROM supplier_api.demo_slots WHERE starts_at > now() ORDER BY starts_at`), offers: await tx.rows(`SELECT id, title FROM supplier_api.offers WHERE live ORDER BY title`), team: await tx.rows(`SELECT id, name FROM supplier_api.team ORDER BY name`) }))
  }

  @Get('partners') partners(@Me() me: Actor) {
    return this.read(me, async (tx) => ({
      results: await tx.rows(`SELECT * FROM supplier_api.partner_results ORDER BY won DESC, deals DESC`), applications: await tx.rows(`SELECT * FROM supplier_api.partnerships ORDER BY status = 'applied' DESC, applied_at DESC`),
      matches: (await tx.rows(`SELECT * FROM supplier_api.matches LIMIT 2000`)).map((m) => ({
        partner_org_id: m.partner_org_id, product_id: m.product_id, product_name: m.product_name, partner_name: m.partner_name, country: m.country, partner_type: m.partner_type, won: m.won, stars: m.stars,
        ...matchPartner({ industries: m.product_industries, segments: m.product_segments, countries: m.product_countries, category: m.category }, { industries: m.industries, segments: m.segments, coverage: m.coverage, country: m.country, wonInCategory: m.won_in_category }),
      })).filter((m) => m.score > 0).sort((a, b) => b.score - a.score).slice(0, 30),
    }))
  }
  @Post('partnerships/:id/opinion') @Can('catalogue') @HttpCode(204) opinion(@Me() me: Actor, @Id() id: string, @Input(z.object({ opinion: z.enum(['yes', 'no']), note: optionalText(500) })) b: { opinion: 'yes' | 'no'; note?: string }) { return this.listing.giveOpinion(me, id, b.opinion, b.note) }
  @Post('products/:id/suggestions') @Can('catalogue') @HttpCode(204) suggest(@Me() me: Actor, @Id() id: string, @Input(z.object({ partnerOrgId: uuid })) b: { partnerOrgId: string }) { return this.listing.suggestPartner(me, id, b.partnerOrgId) }

  @Get('leads') leads(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM supplier_api.leads ORDER BY submitted_at DESC`)) }
  @Post('leads/:id/response') @Can('leads') @HttpCode(204) respond(@Me() me: Actor, @Id() id: string, @Input(Response) b: z.infer<typeof Response>) { return this.leadsService.supplierRespond(me, id, b.canServe, b.note) }

  @Get('deals') deals(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM supplier_api.deals ORDER BY created_at DESC`)) }
  @Get('deals/:id') deal(@Me() me: Actor, @Id() id: string) {
    return this.read(me, async (tx) => ({
      deal: await must(tx.row(`SELECT * FROM supplier_api.deals WHERE id = $1`, [id]), 'Deal'),
      events: await tx.rows(`SELECT * FROM supplier_api.events WHERE opportunity_id = $1 ORDER BY id DESC`, [id]),
      messages: await tx.rows(`SELECT * FROM supplier_api.messages WHERE opportunity_id = $1 ORDER BY created_at`, [id]),
      activities: await tx.rows(`SELECT * FROM supplier_api.activities WHERE opportunity_id = $1 ORDER BY occurred_at DESC`, [id]),
      orders: await tx.rows(`SELECT * FROM supplier_api.orders WHERE opportunity_id = $1 ORDER BY ref`, [id]),
      steps: await tx.rows(`SELECT s.* FROM supplier_api.onboarding_steps s JOIN supplier_api.orders o ON o.id = s.order_id WHERE o.opportunity_id = $1 ORDER BY s.order_id, s.position`, [id]),
      demos: await tx.rows(`SELECT * FROM supplier_api.demos WHERE opportunity_id = $1 ORDER BY created_at DESC`, [id]),
      quotes: await tx.rows(`SELECT * FROM supplier_api.quotes WHERE opportunity_id = $1 ORDER BY version DESC`, [id]),
      files: await tx.rows(`SELECT * FROM supplier_api.files WHERE opportunity_id = $1 ORDER BY created_at DESC`, [id]),
      comments: await tx.rows(`SELECT * FROM supplier_api.comments WHERE opportunity_id = $1 ORDER BY created_at`, [id]),
      tasks: await tx.rows(`SELECT * FROM supplier_api.tasks WHERE opportunity_id = $1 ORDER BY due_at`, [id]),
      team: await tx.rows(`SELECT id, name, role FROM supplier_api.team ORDER BY name`),
      // Decides whether the company may prepare quotes: only where it sets the selling price itself.
      offer: await tx.row(`SELECT f.pricing_model, f.currency, f.billing, f.list_price_minor AS price_minor FROM supplier_api.deals d JOIN supplier_api.products p ON p.id = d.product_id JOIN supplier_api.offers f ON f.id = p.offer_id WHERE d.id = $1`, [id]),
    }))
  }
  @Post('deals/:id/contact') @Can('deals') @HttpCode(200) contact(@Me() me: Actor, @Id() id: string) { return this.pipeline.revealContact(me, id) }
  @Post('deals/:id/stage') @Can('deals') @HttpCode(204) stage(@Me() me: Actor, @Id() id: string, @Input(Stage) b: z.infer<typeof Stage>) { return this.pipeline.moveStage(me, id, b.to, b.evidence) }
  @Post('deals/:id/activities') @Can('deals') @HttpCode(204) activity(@Me() me: Actor, @Id() id: string, @Input(Activity) b: z.infer<typeof Activity>) { return this.pipeline.addActivity(me, id, b) }
  @Post('deals/:id/messages') @Can('deals') message(@Me() me: Actor, @Id() id: string, @Input(Message) b: z.infer<typeof Message>) { return this.pipeline.sendMessage(me, id, b.body) }
  @Post('orders/:id/delivered') @Can('delivery') @HttpCode(204) delivered(@Me() me: Actor, @Id() id: string, @Input(z.object({ note: optionalText() })) b: { note?: string }) { return this.orders.confirmDelivery(me, id, b.note) }

  @Get('money') @Can('money') money(@Me() me: Actor) {
    return this.read(me, async (tx) => ({ totals: await this.totals(tx), items: await tx.rows(`SELECT * FROM supplier_api.earnings ORDER BY created_at DESC, id LIMIT 500`), payouts: await tx.rows(`SELECT * FROM supplier_api.payouts ORDER BY created_at DESC`) }))
  }
}
