import { Controller, Delete, Get, HttpCode, Inject, Post, Put } from '@nestjs/common'
import { calculateCommission, percentOf, type Trigger, withCampaignRate } from '@app/domain'
import { z } from 'zod'
import { readPolicy } from '../catalogue/policy.ts'
import { pushHost, pushPublicKey } from '../outbox/push.ts'
import { type Actor, Db, must, RuleError } from '../shared/core.ts'
import { Audience, Can, Id, Input, Me, optionalText, Query, Roles, text, uuid } from '../shared/http.ts'
import { type Level, levelOf } from './levels.ts'

const Estimate = z.object({ sale: z.coerce.number().positive().max(1_000_000_000), payments: z.coerce.number().int().min(1).max(36).default(1), campaignId: uuid.optional() })
const Levels = z.object({ levels: z.array(z.object({ name: text(40), minSales: z.coerce.number().int().min(0), benefit: text(300), prioritySupport: z.coerce.boolean().default(false) })).min(1).max(6) })

@Controller('partner')
@Audience('partner')
export class EarningsController {
  constructor(@Inject(Db) private db: Db) {}

  /** What one new customer would earn, worked out by the same rules that pay real commission. */
  @Get('products/:id/estimate') @Can('money') async estimate(@Me() me: Actor, @Id() id: string, @Query(Estimate) q: z.infer<typeof Estimate>) {
    const product = await must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT id, billing, currency, components FROM partner_api.products WHERE id = $1`, [id])), 'Product')
    const campaign = q.campaignId ? await must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT rate_bps FROM partner_api.campaigns WHERE id = $1 AND product_id = $2 AND state = 'running'`, [q.campaignId, id])), 'Campaign') : undefined
    const base = BigInt(Math.round(q.sale * 100))
    const policy = withCampaignRate(readPolicy(product.components), campaign?.rate_bps)
    // Tiers count what this partner has already brought in for the product.
    let collected = await this.db.system(async (tx) => (await tx.row(
      `SELECT coalesce(sum(i.base_minor - i.refunded_minor * i.base_minor / i.total_minor), 0)::bigint AS c FROM core.invoices i JOIN core.orders o ON o.id = i.order_id JOIN core.opportunities op ON op.id = o.opportunity_id
       WHERE i.paid_at IS NOT NULL AND op.partner_org_id = $1 AND op.product_id = $2 AND i.currency = $3`, [me.orgId, id, product.currency]))!.c as bigint)
    const history: Record<string, { periods: number; earnedMinor: bigint }> = {}
    const payments = product.billing === 'one_time' ? 1 : q.payments
    const rows: Array<{ payment: number; amountMinor: string; how: string }> = []
    let total = 0n
    for (let n = 1; n <= payments; n++) {
      const trigger: Trigger = n === 1 ? 'first_sale' : 'recurring'
      const lines = calculateCommission(policy, { trigger, baseMinor: base, history, collectedBeforeMinor: collected })
      for (const l of lines) {
        const h = history[l.key] ??= { periods: 0, earnedMinor: 0n }
        h.periods++; h.earnedMinor += l.amountMinor
      }
      const sum = lines.reduce((a, l) => a + l.amountMinor, 0n)
      rows.push({ payment: n, amountMinor: String(sum), how: lines.map((l) => l.explanation).join(', ') || 'Nothing on this payment' })
      total += sum
      collected += base
    }
    const steps = policy.components.flatMap((c) => (c.kind === 'milestone' ? [{ stage: c.stage, amountMinor: String(c.amountMinor) }] : []))
    return { currency: product.currency, payments: rows, totalMinor: String(total), steps }
  }

  @Get('level') async level(@Me() me: Actor) {
    return this.db.system(async (tx) => ({ level: await levelOf(tx, me.orgId), levels: await tx.rows(`SELECT * FROM core.partner_levels ORDER BY position`) }))
  }
}

@Controller('desk')
@Audience('platform')
export class LevelsController {
  constructor(@Inject(Db) private db: Db) {}
  @Get('levels') async levels() {
    return this.db.system(async (tx) => ({
      levels: await tx.rows(`SELECT * FROM core.partner_levels ORDER BY position`),
      recommend: await tx.row(`SELECT count(*)::int AS answers, count(*) FILTER (WHERE score >= 9)::int AS would, count(*) FILTER (WHERE score <= 6)::int AS would_not FROM core.recommendations`),
      comments: await tx.rows(`SELECT r.score, r.comment, r.created_at, o.ref FROM core.recommendations r JOIN core.orders o ON o.id = r.order_id ORDER BY r.created_at DESC LIMIT 50`),
    }))
  }
  @Put('levels') @Roles('admin') @HttpCode(204) async save(@Input(Levels) b: z.infer<typeof Levels>) {
    const l = b.levels
    if (l[0]!.minSales !== 0 || l.some((x, i) => i > 0 && x.minSales <= l[i - 1]!.minSales)) throw new RuleError('The first level starts at 0 sales, and each next one needs more')
    await this.db.system(async (tx) => {
      await tx.rows(`DELETE FROM core.partner_levels`)
      for (const [i, x] of l.entries()) await tx.rows(`INSERT INTO core.partner_levels (position, name, min_sales, benefit, priority_support) VALUES ($1, $2, $3, $4, $5)`, [i + 1, x.name, x.minSales, x.benefit, x.prioritySupport])
    })
  }
}

const Subscription = z.object({ endpoint: z.url().max(1000) })

/** Alerts on a phone or computer, for whoever is signed in. */
@Controller('push')
@Audience('partner', 'platform', 'customer')
export class PushController {
  constructor(@Inject(Db) private db: Db) {}
  @Get('key') key() { return { key: pushPublicKey() } }
  @Post('subscribe') @HttpCode(204) async subscribe(@Me() me: Actor, @Input(Subscription) b: { endpoint: string }) {
    if (!pushHost(b.endpoint)) throw new RuleError('This browser’s alert service is not one we can send to')
    await this.db.system((tx) => tx.rows(`INSERT INTO core.push_subscriptions (endpoint, user_id, org_id) VALUES ($1, $2, $3) ON CONFLICT (endpoint) DO UPDATE SET user_id = $2, org_id = $3, latest_title = NULL, latest_path = NULL`, [b.endpoint, me.userId, me.orgId]))
  }
  @Post('unsubscribe') @HttpCode(204) async unsubscribe(@Me() me: Actor, @Input(Subscription) b: { endpoint: string }) {
    await this.db.system((tx) => tx.rows(`DELETE FROM core.push_subscriptions WHERE endpoint = $1 AND user_id = $2`, [b.endpoint, me.userId]))
  }
  @Post('latest') @HttpCode(200) async latest(@Me() me: Actor, @Input(Subscription) b: { endpoint: string }) {
    const s = await this.db.system((tx) => tx.row(`SELECT latest_title, latest_path FROM core.push_subscriptions WHERE endpoint = $1 AND user_id = $2 AND org_id = $3`, [b.endpoint, me.userId, me.orgId]))
    return { title: s?.latest_title ?? 'You have a new notice', path: s?.latest_path ?? '/' }
  }
}

const TestLead = z.object({ productId: uuid, companyName: text(200), country: z.string().length(2), contactName: text(120), contactEmail: z.email(), requirement: text(2000), notes: optionalText(2000) })

/** Practice addresses for people connecting their own software. They write to their own table only: no lead, customer or money record is made. */
@Controller('test')
@Audience('partner')
export class SandboxController {
  constructor(@Inject(Db) private db: Db) {}
  @Get('products') @Can('catalogue') async products(@Me() me: Actor) {
    return { products: await this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.rows(`SELECT id, name, currency FROM partner_api.products ORDER BY name LIMIT 100`)) }
  }
  @Get('leads') @Can('leads') async leads(@Me() me: Actor) {
    return { leads: (await this.db.system((tx) => tx.rows(`SELECT id, data, created_at FROM core.sandbox_leads WHERE org_id = $1 ORDER BY created_at DESC LIMIT 100`, [me.orgId]))).map((r) => ({ id: r.id, createdAt: r.created_at, ...r.data })) }
  }
  @Post('leads') @Can('leads') async add(@Me() me: Actor, @Input(TestLead) b: z.infer<typeof TestLead>) {
    await must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT 1 FROM partner_api.products WHERE id = $1`, [b.productId])), 'Product')
    const r = await this.db.system((tx) => tx.row(`INSERT INTO core.sandbox_leads (org_id, data) VALUES ($1, $2) RETURNING id`, [me.orgId, JSON.stringify(b)]))
    return { id: r!.id as string, status: 'submitted', test: true }
  }
  @Delete('leads') @Can('leads') @HttpCode(204) async clear(@Me() me: Actor) {
    await this.db.system((tx) => tx.rows(`DELETE FROM core.sandbox_leads WHERE org_id = $1`, [me.orgId]))
  }
}
