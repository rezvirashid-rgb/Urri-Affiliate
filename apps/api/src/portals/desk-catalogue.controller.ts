import type { Tx } from '@app/db'
import { matchPartner, STAGE_TYPES } from '@app/domain'
import { Controller, Delete, Get, HttpCode, Inject, Post, Put, Query } from '@nestjs/common'
import { z } from 'zod'
import { Upload } from '../account/account.controller.ts'
import { CONTENT_KINDS, EnablementService } from '../catalogue/enablement.service.ts'
import { QualificationService } from '../catalogue/qualification.service.ts'
import { ListingService } from '../catalogue/listing.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { amount, Audience, bps, country, Id, Input, link, Me, optionalText, tags, text, uuid, when } from '../shared/http.ts'

const Content = z.object({ kind: z.enum(CONTENT_KINDS), title: text(200), body: optionalText(20_000), link: link.optional(), industry: optionalText(60), file: Upload.optional() })
const Listing = z.object({
  name: optionalText(120), summary: optionalText(300), description: optionalText(5000), productType: z.enum(['saas', 'software', 'hardware', 'goods', 'service', 'training']), industries: tags.default([]), segments: tags.default([]), countries: z.array(country).max(250).default([]),
  problems: optionalText(), features: z.array(text(200)).max(40).default([]), alternatives: optionalText(), requirements: optionalText(), support: optionalText(), priceOnRequest: z.boolean().default(false), maxDiscountBps: bps.max(9000).default(0),
  volumeBreaks: z.array(z.object({ fromQuantity: z.number().int().min(2), discountBps: bps })).max(10).default([]), recruitment: z.enum(['open', 'approval', 'invite']).default('approval'), trainingRequired: z.boolean().default(true), trainingException: optionalText(300), allowCompeting: z.boolean().default(true),
  allowSubPartners: z.boolean().default(true), attribution: z.enum(['lead_owner', 'first_touch', 'last_touch']).default('lead_owner'), onboarding: z.array(text(200)).max(30).default([]), salesControl: z.enum(['shared', 'partner_led', 'supplier_led']).optional(),
})
const Option = z.object({ name: text(200), description: optionalText(500), unitPrice: amount, unitNet: amount.optional(), recurring: z.boolean().default(false) })
const Course = z.object({
  id: uuid.optional(), productId: uuid.optional(), title: text(200), summary: text(500), passBps: bps.min(1).default(8000), validMonths: z.number().int().min(1).max(60).optional(),
  titleBn: optionalText(200), basic: z.boolean().default(false), ask: z.number().int().min(1).max(50).optional(), again: z.iso.date().optional(),
  lessons: z.array(z.object({ title: text(200), body: text(20_000), link: link.optional(), titleBn: optionalText(200), bodyBn: optionalText(20_000), contentId: uuid.optional() })).min(1, 'Add at least one lesson').max(50),
  questions: z.array(z.object({ prompt: text(500), options: z.array(text(300)).min(2).max(6), answer: z.number().int().min(0).max(5), promptBn: optionalText(500), optionsBn: z.array(text(300)).max(6).optional() })).max(50).default([]),
})
const Workflow = z.object({ name: text(60), steps: z.array(z.object({ label: text(60), type: z.enum(STAGE_TYPES), requires: tags.max(6).default([]) })).min(1).max(12) })

/** Everything about a listing beyond its price: details, options, sales material, training, and who may sell it. */
@Audience('platform') @Controller('desk')
export class DeskCatalogueController {
  constructor(@Inject(Db) private db: Db, @Inject(ListingService) private listing: ListingService, @Inject(EnablementService) private enablement: EnablementService, @Inject(QualificationService) private qualify: QualificationService) {}
  private read<T>(work: (tx: Tx) => Promise<T>) { return this.db.system(work) }

  @Get('products/:id') product(@Id() id: string) {
    return this.read(async (tx) => {
      const product = await must(tx.row(`SELECT p.*, c.name AS category, pr.price_minor, pol.components, f.id AS offer_id, f.ref AS offer_ref, f.title AS offer_title, f.pricing_model, f.net_price_minor, f.total_commission_bps, o.id AS supplier_id, o.name AS supplier_name FROM core.products p JOIN core.categories c ON c.id = p.category_id
        JOIN core.current_prices pr ON pr.product_id = p.id JOIN core.current_policies pol ON pol.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id JOIN core.supplier_offers f ON f.id = s.offer_id JOIN core.organizations o ON o.id = f.supplier_org_id WHERE p.id = $1`, [id]), 'Product')
      const partners = await tx.rows(`SELECT o.id, o.name, o.country, o.industries, o.segments, o.coverage, ps.status, st.won, st.stars, (SELECT count(*)::int FROM core.opportunities d JOIN core.products x ON x.id = d.product_id WHERE d.partner_org_id = o.id AND d.stage_type = 'won' AND x.category_id = $2) AS won_in_category
        FROM core.organizations o JOIN core.partner_stats st ON st.partner_org_id = o.id LEFT JOIN core.partnerships ps ON ps.partner_org_id = o.id AND ps.product_id = $1 WHERE o.kind = 'partner' AND o.status = 'active' ORDER BY o.name`, [id, product.category_id])
      const backup = await tx.row(`SELECT b.offer_id, f.title, o.name AS supplier_name FROM core.product_backups b JOIN core.supplier_offers f ON f.id = b.offer_id JOIN core.organizations o ON o.id = f.supplier_org_id WHERE b.product_id = $1`, [id])
      const reports = await tx.rows(`SELECT t.id, t.ref, t.subject, t.kind, t.created_at FROM core.tickets t WHERE t.product_id = $1 AND t.kind IN ('complaint', 'violation') AND t.status <> 'resolved' ORDER BY t.created_at DESC`, [id])
      return {
        reports, backup: backup ?? null,
        product, options: await tx.rows(`SELECT * FROM core.product_options WHERE product_id = $1 AND active ORDER BY name`, [id]),
        exclusivities: await tx.rows(`SELECT e.*, o.name AS partner_name FROM core.exclusivities e JOIN core.organizations o ON o.id = e.partner_org_id WHERE product_id = $1 ORDER BY ends_at`, [id]),
        content: await tx.rows(`SELECT id, kind, title, body, link, file_id, industry, status FROM core.content_items WHERE product_id = $1 AND status = 'published' ORDER BY kind, title`, [id]), courses: await tx.rows(`SELECT id, title, status FROM core.courses WHERE product_id = $1 AND status <> 'retired'`, [id]),
        partners: partners.filter((p) => p.status).map(({ industries: _i, segments: _s, coverage: _c, ...p }) => p),
        matches: partners.filter((p) => !p.status).map((p) => ({ id: p.id, name: p.name, country: p.country, won: p.won, stars: p.stars, ...matchPartner({ industries: product.industries, segments: product.segments, countries: product.countries, category: product.category }, { industries: p.industries, segments: p.segments, coverage: p.coverage, country: p.country, wonInCategory: p.won_in_category }) })).sort((a, b) => b.score - a.score).slice(0, 20),
      }
    })
  }
  @Put('products/:id') @HttpCode(204) edit(@Me() me: Actor, @Id() id: string, @Input(Listing) b: z.infer<typeof Listing>) { return this.listing.edit(me, id, b) }
  @Put('products/:id/image') @HttpCode(204) image(@Me() me: Actor, @Id() id: string, @Input(Upload) b: z.infer<typeof Upload>) { return this.listing.setImage(me, id, b) }
  @Post('products/:id/options') @HttpCode(204) option(@Me() me: Actor, @Id() id: string, @Input(Option) b: z.infer<typeof Option>) { return this.listing.addOption(me, id, b) }
  @Delete('options/:id') @HttpCode(204) retireOption(@Id() id: string) { return this.listing.retireOption(id) }
  @Post('products/:id/exclusivities') @HttpCode(204) exclusive(@Me() me: Actor, @Id() id: string, @Input(z.object({ partnerOrgId: uuid, country: country.optional(), industry: optionalText(60), endsAt: when })) b: { partnerOrgId: string; country?: string; industry?: string; endsAt: string }) { return this.listing.addExclusivity(me, id, b) }
  @Delete('exclusivities/:id') @HttpCode(204) endExclusive(@Id() id: string) { return this.listing.endExclusivity(id) }
  @Post('products/:id/invitations') @HttpCode(204) invite(@Me() me: Actor, @Id() id: string, @Input(z.object({ partnerOrgId: uuid })) b: { partnerOrgId: string }) { return this.listing.invitePartner(me, id, b.partnerOrgId) }
  @Put('products/:id/featured') @HttpCode(204) feature(@Me() me: Actor, @Id() id: string, @Input(z.object({ until: when.nullable() })) b: { until: string | null }) { return this.listing.feature(me, id, b.until) }
  @Post('workflows') workflow(@Me() me: Actor, @Input(Workflow) b: z.infer<typeof Workflow>) { return this.listing.addWorkflow(me, b.name, b.steps) }

  // Who is qualified
  @Get('qualification') qualification() { return this.qualify.overview() }
  @Get('training-report') trainingReport(@Query('product') product?: string) { return this.qualify.report(product ? uuid.parse(product) : undefined) }
  @Post('qualification/exceptions') @HttpCode(204) exception(@Me() me: Actor, @Input(z.object({ userId: uuid, courseId: uuid, days: z.number().int().min(1).max(365), reason: text(300) })) b: { userId: string; courseId: string; days: number; reason: string }) { return this.qualify.allow(me, b.userId, b.courseId, b.days, b.reason) }
  @Post('qualification/:id/withdraw') @HttpCode(204) withdraw(@Me() me: Actor, @Id() id: string, @Input(z.object({ reason: text(300) })) b: { reason: string }) { return this.qualify.withdraw(me, id, b.reason) }

  // Sales material and training
  @Get('content') content() {
    return this.read(async (tx) => ({
      published: await tx.rows(`SELECT c.id, c.kind, c.title, c.industry, c.link, c.file_id, c.created_at, p.name AS product_name FROM core.content_items c JOIN core.products p ON p.id = c.product_id WHERE c.status = 'published' ORDER BY p.name, c.kind, c.title LIMIT 500`),
      courses: await tx.rows(`SELECT c.id, c.title, c.summary, c.status, c.pass_bps, c.valid_months, c.product_id, jsonb_array_length(c.lessons) AS lessons, jsonb_array_length(c.questions) AS questions, p.name AS product_name, (SELECT count(DISTINCT user_id)::int FROM core.course_results r WHERE r.course_id = c.id AND r.passed) AS certified FROM core.courses c LEFT JOIN core.products p ON p.id = c.product_id WHERE c.status <> 'retired' ORDER BY p.name NULLS FIRST, c.title`),
      products: await tx.rows(`SELECT id, name FROM core.products ORDER BY name`), kinds: CONTENT_KINDS,
    }))
  }
  @Post('products/:id/content') addContent(@Me() me: Actor, @Id() id: string, @Input(Content) b: z.infer<typeof Content>) { return this.enablement.publishContent(me, id, b) }
  @Post('content/:id/version') newVersion(@Me() me: Actor, @Id() id: string, @Input(Content.omit({ kind: true })) b: Omit<z.infer<typeof Content>, 'kind'>) { return this.enablement.replaceContent(me, id, b) }
  @Delete('content/:id') @HttpCode(204) retire(@Id() id: string) { return this.enablement.retireContent(id) }
  @Get('courses/:id') course(@Id() id: string) { return must(this.read((tx) => tx.row(`SELECT * FROM core.courses WHERE id = $1`, [id])), 'Course') }
  @Post('courses') saveCourse(@Me() me: Actor, @Input(Course) b: z.infer<typeof Course>) { return this.enablement.saveCourse(me, b) }
  @Post('courses/:id/status') @HttpCode(204) courseStatus(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['published', 'retired']) })) b: { status: 'published' | 'retired' }) { return this.enablement.setCourseStatus(me, id, b.status) }
}
