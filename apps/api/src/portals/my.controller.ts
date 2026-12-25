import { ORG_ROLES } from '@app/domain'
import { Controller, Delete, Get, HttpCode, Inject, Post, Put } from '@nestjs/common'
import { z } from 'zod'
import { BookingService } from '../booking/booking.service.ts'
import { CrmService } from '../crm/crm.service.ts'
import { IdentityService } from '../identity/identity.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { Audience, Can, country, email, Id, Input, Me, optionalText, text } from '../shared/http.ts'
import { Booking } from './work.controller.ts'
import { limit } from '../shared/limits.ts'

type Customer = Actor<'customer'>
const Question = z.object({ product: text(120), message: text(), phone: optionalText(40), wantsDemo: z.boolean().default(false), wantsQuote: z.boolean().default(false), consent: z.literal(true, 'Please confirm that we may contact you') })
const Company = z.object({ name: text(200), country, website: optionalText(200) })

/** What a signed-in customer has besides their orders: questions, saved products and their team. Orders use the same routes as a private link, under /portal/me. */
@Audience('customer') @Controller('my')
export class MyController {
  constructor(@Inject(Db) private db: Db, @Inject(CrmService) private crm: CrmService, @Inject(IdentityService) private identity: IdentityService, @Inject(BookingService) private booking: BookingService) {}

  @Get() home(@Me() me: Customer) {
    return this.db.run({ as: 'customer', accountId: me.orgId }, async (tx) => ({
      enquiries: await tx.rows(`SELECT * FROM customer_api.enquiries ORDER BY created_at DESC`), saved: await tx.rows(`SELECT * FROM customer_api.saved_products ORDER BY saved_at DESC`),
      products: await tx.rows(`SELECT slug, name FROM customer_api.products ORDER BY name`),
    }))
  }
  @Post('enquiries') async ask(@Me() me: Customer, @Input(Question) b: z.infer<typeof Question>) {
    await limit(`enquiry:${me.orgId}`, 20, 60)
    return this.crm.enquire(b.product, { ...await this.contact(me, b.phone), message: b.message, wantsDemo: b.wantsDemo, wantsQuote: b.wantsQuote }, { accountId: me.orgId })
  }
  @Post('bookings') async book(@Me() me: Customer, @Input(Booking.extend({ product: text(120) })) b: z.infer<typeof Booking> & { product: string }) {
    await limit(`booking:${me.orgId}`, 20, 60)
    const who = await this.contact(me, b.phone)
    return this.booking.fromEnquiry(b.product, { ...b, phone: b.phone ?? who.contactPhone }, who, { accountId: me.orgId })
  }
  private async contact(me: Customer, phone?: string) {
    const who = await must(this.db.system((tx) => tx.row(`SELECT u.email, u.phone, o.country, o.website FROM core.users u, core.organizations o WHERE u.id = $1 AND o.id = $2`, [me.userId, me.orgId])), 'Account')
    return { companyName: me.orgName, country: who.country as string, website: who.website as string ?? undefined, contactName: me.userName, contactEmail: who.email as string, contactPhone: phone ?? who.phone as string ?? undefined }
  }
  @Post('saved/:id') @HttpCode(204) async save(@Me() me: Customer, @Id() id: string) {
    await must(this.db.run({ as: 'customer' }, (tx) => tx.row(`SELECT id FROM customer_api.products WHERE id = $1`, [id])), 'Product')
    await this.db.system((tx) => tx.rows(`INSERT INTO core.saved_products (org_id, product_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [me.orgId, id]))
  }
  @Delete('saved/:id') @HttpCode(204) async unsave(@Me() me: Customer, @Id() id: string) { await this.db.system((tx) => tx.rows(`DELETE FROM core.saved_products WHERE org_id = $1 AND product_id = $2`, [me.orgId, id])) }

  @Get('account') account(@Me() me: Customer) {
    return this.db.system(async (tx) => ({
      company: await tx.row(`SELECT ref, name, country, website FROM core.organizations WHERE id = $1`, [me.orgId]),
      members: await tx.rows(`SELECT u.id, u.name, u.email, m.role, u.email_verified_at IS NOT NULL AS verified FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY m.joined_at`, [me.orgId]),
      invites: await tx.rows(`SELECT id, email, role, expires_at FROM core.access_links WHERE org_id = $1 AND kind = 'invite' AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC`, [me.orgId]),
      roles: Object.entries(ORG_ROLES.customer).map(([key, r]) => ({ key, label: r.label })),
    }))
  }
  @Put('account') @Can('account') @HttpCode(204) async company(@Me() me: Customer, @Input(Company) b: z.infer<typeof Company>) { await this.db.system((tx) => tx.rows(`UPDATE core.organizations SET name = $2, country = $3, website = $4 WHERE id = $1`, [me.orgId, b.name, b.country, b.website ?? null])) }
  @Post('team/invites') @Can('team') invite(@Me() me: Customer, @Input(z.object({ email, role: text(40) })) b: { email: string; role: string }) { return this.identity.invite(me, b) }
  @Delete('team/invites/:id') @Can('team') @HttpCode(204) cancel(@Me() me: Customer, @Id() id: string) { return this.identity.cancelInvite(me, id) }
  @Put('team/:id') @Can('team') @HttpCode(204) role(@Me() me: Customer, @Id() id: string, @Input(z.object({ role: text(40) })) b: { role: string }) { return this.identity.setRole(me, id, b.role) }
  @Delete('team/:id') @Can('team') @HttpCode(204) remove(@Me() me: Customer, @Id() id: string) { return this.identity.setRole(me, id, null) }
}
