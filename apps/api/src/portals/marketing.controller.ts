import { Controller, Delete, Get, HttpCode, Inject, Post, Put, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { Upload } from '../account/account.controller.ts'
import { FilesService } from '../files/files.service.ts'
import { FORMATS, LAYOUTS, MarketingService } from '../marketing/marketing.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { Audience, Can, Id, Input, Me, optionalText, Query, text, uuid } from '../shared/http.ts'

const colour = z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Choose a colour')
const Brand = z.object({ colour, contact: optionalText(90), logo: Upload.optional(), noLogo: z.boolean().optional() })
const Words = z.object({ headline: text(90), body: optionalText(240), action: optionalText(40), caption: optionalText(2200) })
const Template = Words.extend({ name: text(80), productId: uuid.optional(), format: z.enum(FORMATS), layout: z.enum(LAYOUTS), colour, picture: Upload.optional() })
const Start = z.object({ templateId: uuid, productId: uuid.optional(), campaign: text(80) })
const Edit = Words.extend({ format: z.enum(FORMATS), coBranded: z.boolean().default(false) })
const Find = z.object({ q: optionalText(80), product: z.string().optional().transform((v) => (v && uuid.safeParse(v).success ? v : undefined)), kind: optionalText(40), industry: optionalText(80) })

/** Everything a partner can learn from, show or post, in one place. */
@Audience('partner') @Controller('partner')
export class MarketingController {
  constructor(@Inject(Db) private db: Db, @Inject(MarketingService) private marketing: MarketingService, @Inject(FilesService) private files: FilesService) {}
  private read<T>(me: Actor, work: Parameters<Db['run']>[1]) { return this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, work) as Promise<T> }

  @Get('library') library(@Me() me: Actor, @Query(Find) f: z.infer<typeof Find>) {
    return this.read(me, async (tx) => ({
      // Courses, templates and material in one list, newest first. Percent signs in the search are plain text.
      items: await tx.rows(`WITH found AS (
          SELECT c.id, c.kind, c.title, c.body, c.link, c.file_id, c.industry, c.created_at, c.product_id, c.replaces_id IS NOT NULL AS updated FROM partner_api.content c
          UNION ALL SELECT c.id, 'course', c.title, c.summary, NULL, NULL, NULL, c.created_at, c.product_id, false FROM partner_api.courses c
          UNION ALL SELECT t.id, 'template', t.name, t.headline, NULL, NULL, NULL, t.created_at, t.product_id, false FROM partner_api.design_templates t)
        SELECT f.*, p.name AS product_name, p.slug, f.created_at > now() - interval '14 days' AS fresh FROM found f LEFT JOIN partner_api.products p ON p.id = f.product_id
        WHERE ($1::text IS NULL OR strpos(lower(concat_ws(' ', f.title, f.body, p.name, p.summary, f.industry)), lower($1)) > 0) AND ($2::uuid IS NULL OR f.product_id = $2) AND ($3::text IS NULL OR f.kind = $3)
          AND ($4::text IS NULL OR f.industry = $4 OR $4 = ANY (p.industries)) ORDER BY f.created_at DESC, f.title LIMIT 200`, [f.q ?? null, f.product ?? null, f.kind ?? null, f.industry ?? null]),
      products: await tx.rows(`SELECT id, name, industries FROM partner_api.products ORDER BY name`),
    }))
  }
  @Get('marketing') home(@Me() me: Actor) {
    return this.read(me, async (tx) => ({
      templates: await tx.rows(`SELECT * FROM partner_api.design_templates ORDER BY created_at DESC`), designs: await tx.rows(`SELECT * FROM partner_api.designs ORDER BY created_at DESC LIMIT 200`), brands: await tx.rows(`SELECT * FROM partner_api.brands`),
      products: await tx.rows(`SELECT id, name, summary FROM partner_api.products WHERE partnership_status = 'approved' ORDER BY name`),
    }))
  }
  @Put('marketing/brand') @Can('leads') @HttpCode(204) brand(@Me() me: Actor, @Input(Brand) b: z.infer<typeof Brand>) { return this.marketing.saveBrand(me, b) }
  @Post('marketing/designs') @Can('leads') create(@Me() me: Actor, @Input(Start) b: z.infer<typeof Start>) { return this.marketing.createDesign(me, b) }
  @Get('marketing/designs/:id') design(@Me() me: Actor, @Id() id: string) {
    return this.read(me, async (tx) => ({ design: await must(tx.row(`SELECT * FROM partner_api.designs WHERE id = $1`, [id]), 'Design'), brands: await tx.rows(`SELECT * FROM partner_api.brands`) }))
  }
  @Put('marketing/designs/:id') @Can('leads') @HttpCode(204) save(@Me() me: Actor, @Id() id: string, @Input(Edit) b: z.infer<typeof Edit>) { return this.marketing.saveDesign(me, id, b) }
  /** Logos, and the pictures of templates this partner may use or has used. */
  @Get('marketing/files/:id') async file(@Me() me: Actor, @Id() id: string, @Res() res: Response) {
    this.files.send(res, await this.files.open(id, () => this.read(me, (tx) => tx.row(`SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM partner_api.brands WHERE logo_file_id = $1) OR EXISTS (SELECT 1 FROM partner_api.design_templates WHERE picture_file_id = $1) OR EXISTS (SELECT 1 FROM partner_api.designs WHERE picture_file_id = $1)`, [id]))))
  }
}

/** The platform's brand, its templates, and what partners make of them. */
@Audience('platform') @Controller('desk/marketing')
export class DeskMarketingController {
  constructor(@Inject(Db) private db: Db, @Inject(MarketingService) private marketing: MarketingService) {}
  @Get() home(@Me() me: Actor) {
    return this.db.system(async (tx) => ({
      brand: await must(tx.row(`SELECT o.name, b.colour, b.contact, b.logo_file_id FROM core.organizations o LEFT JOIN core.brand_kits b ON b.org_id = o.id WHERE o.id = $1`, [me.orgId]), 'Brand'),
      templates: await tx.rows(`SELECT t.*, p.name AS product_name, (SELECT count(*)::int FROM core.designs d WHERE d.template_id = t.id) AS used FROM core.design_templates t LEFT JOIN core.products p ON p.id = t.product_id WHERE t.status = 'published' ORDER BY t.created_at DESC`),
      products: await tx.rows(`SELECT id, name, summary FROM core.products WHERE status = 'published' ORDER BY name`),
      // Every link counts, with or without a picture made here.
      campaigns: await tx.rows(`SELECT l.id, l.campaign, l.code, o.id AS partner_id, o.name AS partner_name, p.name AS product_name, t.name AS template_name, coalesce((SELECT sum(v.visits)::int FROM core.link_visits v WHERE v.link_id = l.id), 0) AS visits,
          (SELECT count(*)::int FROM core.enquiries e WHERE e.link_id = l.id) AS enquiries, (SELECT count(*)::int FROM core.opportunities x JOIN core.leads y ON y.id = x.lead_id JOIN core.enquiries e ON e.id = y.enquiry_id WHERE e.link_id = l.id AND x.stage_type = 'won') AS won
        FROM core.referral_links l JOIN core.organizations o ON o.id = l.partner_org_id JOIN core.products p ON p.id = l.product_id LEFT JOIN core.designs d ON d.link_id = l.id LEFT JOIN core.design_templates t ON t.id = d.template_id ORDER BY visits DESC, l.created_at DESC LIMIT 200`),
    }))
  }
  @Put('brand') @HttpCode(204) brand(@Me() me: Actor, @Input(Brand) b: z.infer<typeof Brand>) { return this.marketing.saveBrand(me, b) }
  @Post('templates') add(@Me() me: Actor, @Input(Template) b: z.infer<typeof Template>) { return this.marketing.saveTemplate(me, b) }
  @Put('templates/:id') @HttpCode(204) async edit(@Me() me: Actor, @Id() id: string, @Input(Template) b: z.infer<typeof Template>) { await this.marketing.saveTemplate(me, b, id) }
  @Delete('templates/:id') @HttpCode(204) retire(@Id() id: string) { return this.marketing.retireTemplate(id) }
}
