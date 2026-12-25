import { Controller, Get, HttpCode, Inject, Post, Put } from '@nestjs/common'
import { z } from 'zod'
import { PayoutAccount, Upload } from '../account/account.controller.ts'
import { CatalogueService, type SupplyInput } from '../catalogue/catalogue.service.ts'
import { COLUMNS, ImportService } from '../catalogue/import.service.ts'
import { SuppliersService } from '../catalogue/suppliers.service.ts'
import type { Actor } from '../shared/core.ts'
import { amount, Audience, country, day, email, Id, Input, Me, optionalText, Roles, tags, text } from '../shared/http.ts'
import { Supply } from './desk.controller.ts'

const Supplier = z.object({
  name: text(200), country, website: optionalText(200), brandWords: tags.default([]), contactName: optionalText(120), contactEmail: z.union([z.literal('').transform(() => undefined), email]).optional(), contactPhone: optionalText(40),
  paymentTerms: optionalText(500), contractUntil: day.optional(), notes: optionalText(5000), status: z.enum(['active', 'suspended']).default('active'),
})
const Offer = Supply.omit({ supplierId: true }).extend({ title: text(200), description: optionalText(5000) })
const Cost = z.object({ cost: amount, moveExisting: z.boolean().default(false), reason: text(500), overrideReason: optionalText(500) })
const Import = z.object({ table: z.string().min(1, 'Paste your table or choose a file').max(2_000_000, 'The table is too large'), save: z.boolean().default(false) })

/** Private purchase side: who the products come from, what they cost and what is owed. No other audience has a route to this. */
@Audience('platform') @Controller('desk')
export class SuppliersController {
  constructor(@Inject(SuppliersService) private suppliers: SuppliersService, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(ImportService) private imports: ImportService) {}

  @Get('suppliers') list() { return this.suppliers.list() }
  @Post('suppliers') add(@Me() me: Actor, @Input(Supplier) b: z.infer<typeof Supplier>) { return this.suppliers.save(me, null, b) }
  @Get('suppliers/:id') detail(@Id() id: string) { return this.suppliers.detail(id) }
  @Put('suppliers/:id') save(@Me() me: Actor, @Id() id: string, @Input(Supplier) b: z.infer<typeof Supplier>) { return this.suppliers.save(me, id, b) }
  @Post('suppliers/:id/files') file(@Me() me: Actor, @Id() id: string, @Input(Upload) b: z.infer<typeof Upload>) { return this.suppliers.addFile(me, id, b) }
  @Post('suppliers/:id/accounts') @Roles('finance') @HttpCode(204) account(@Me() me: Actor, @Id() id: string, @Input(PayoutAccount) b: z.infer<typeof PayoutAccount>) { return this.suppliers.addAccount(me, id, b) }
  @Post('suppliers/:id/offers') offer(@Me() me: Actor, @Id() id: string, @Input(Offer) b: z.infer<typeof Offer>) { return this.catalogue.addOffer(me, { ...b, supplierId: id } as SupplyInput & { title: string }) }

  @Put('products/:id/cost') @HttpCode(204) cost(@Me() me: Actor, @Id() id: string, @Input(Cost) b: z.infer<typeof Cost>) { return this.catalogue.changeCost(me, id, b.cost, b) }
  @Get('import/columns') columns() { return COLUMNS.map(({ title, required }) => ({ title, required })) }
  /** Without `save` this only checks. Nothing is stored while any row has an error. */
  @Post('import') @HttpCode(200) import(@Me() me: Actor, @Input(Import) b: z.infer<typeof Import>) { return this.imports.run(me, b.table, b.save) }
}
