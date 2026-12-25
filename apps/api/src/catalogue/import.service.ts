import type { Row } from '@app/db'
import { parsePercent, parseTable } from '@app/domain'
import { HttpException, Inject, Injectable } from '@nestjs/common'
import { type Actor, Db, recordEvent, RuleError } from '../shared/core.ts'
import { CatalogueService, type ProductInput } from './catalogue.service.ts'

/** Columns of the import sheet. The first word is the heading in the template; the others are also accepted. */
export const COLUMNS = [
  { key: 'name', title: 'Product', also: ['name', 'product name'], required: true },
  { key: 'summary', title: 'Summary', also: ['short description'], required: true },
  { key: 'description', title: 'Description', also: [], required: true },
  { key: 'category', title: 'Category', also: [], required: true },
  { key: 'type', title: 'Type', also: ['product type'], required: false },
  { key: 'supplier', title: 'Supplier', also: ['supplier name', 'bought from'], required: true },
  { key: 'billing', title: 'Billing', also: ['billing period'], required: true },
  { key: 'currency', title: 'Currency', also: [], required: true },
  { key: 'cost', title: 'Cost', also: ['purchase price', 'buying price', 'cost per sale'], required: true },
  { key: 'price', title: 'Price', also: ['selling price'], required: true },
  { key: 'commission', title: 'Commission %', also: ['commission', 'first sale %'], required: true },
  { key: 'renewal', title: 'Renewal commission %', also: ['renewal commission', 'renewal %'], required: false },
  { key: 'brand', title: 'Brand', also: [], required: false },
  { key: 'features', title: 'Features', also: [], required: false },
] as const
type Key = (typeof COLUMNS)[number]['key']
const BILLING: Record<string, 'one_time' | 'monthly' | 'annual'> = { 'one-time': 'one_time', 'one time': 'one_time', one_time: 'one_time', once: 'one_time', monthly: 'monthly', month: 'monthly', annual: 'annual', yearly: 'annual', year: 'annual' }
const TYPES = ['saas', 'software', 'hardware', 'goods', 'service', 'training']
const MAX_ROWS = 200

export interface ImportRow { line: number; name: string; supplier: string; cost: string; price: string; currency: string; errors: string[] }
class Undo extends Error {}

/** Adds many products from a spreadsheet. A check runs exactly the same steps as the import, then takes them back. */
@Injectable()
export class ImportService {
  constructor(@Inject(Db) private db: Db, @Inject(CatalogueService) private catalogue: CatalogueService) {}

  async run(me: Actor, text: string, save: boolean): Promise<{ rows: ImportRow[]; saved: boolean }> {
    const table = this.read(text)
    let rows: ImportRow[] = []
    try {
      await this.db.system(async (tx) => {
        const known = {
          suppliers: await tx.rows(`SELECT id, ref, name FROM core.organizations WHERE kind = 'supplier' AND status = 'active'`), categories: await tx.rows(`SELECT id, name FROM core.categories WHERE active`),
          names: new Set((await tx.rows(`SELECT lower(name) AS name FROM core.products`)).map((p) => p.name as string)),
        }
        for (const { line, cells } of table) {
          const errors: string[] = []
          const input = this.toProduct(cells, known, errors)
          if (input) {
            await tx.rows('SAVEPOINT one')
            try {
              await this.catalogue.create(tx, me, input)
              known.names.add(input.name.toLowerCase())
            } catch (e) {
              // Only a rule can be explained to the reader. Anything else stops the import.
              if (!(e instanceof HttpException)) throw e
              await tx.rows('ROLLBACK TO SAVEPOINT one')
              errors.push(e.message)
            }
          }
          rows.push({ line, name: cells.name, supplier: cells.supplier, cost: cells.cost, price: cells.price, currency: cells.currency.toUpperCase(), errors })
        }
        if (!save || rows.some((r) => r.errors.length)) throw new Undo()
        await recordEvent(tx, me, { type: 'product.imported', subject: ['organization', me.orgId], summary: `${rows.length} products imported as drafts` })
      })
    } catch (e) {
      if (!(e instanceof Undo)) throw e
      return { rows, saved: false }
    }
    return { rows, saved: true }
  }

  private read(text: string): Array<{ line: number; cells: Record<Key, string> }> {
    const [top, ...body] = parseTable(text).map((cells, i) => ({ line: i + 1, cells })).filter((r) => r.cells.some(Boolean)), head = top?.cells
    if (!head || !body.length) throw new RuleError('Add a heading row and at least one product')
    if (body.length > MAX_ROWS) throw new RuleError(`Import up to ${MAX_ROWS} products at a time`)
    const plain = (s: string) => s.toLowerCase().replace(/[*:]/g, '').replace(/\s+/g, ' ').trim()
    const at = new Map<Key, number>()
    for (const c of COLUMNS) {
      const i = head.findIndex((h) => [c.title.toLowerCase(), ...c.also].includes(plain(h)))
      if (i >= 0) at.set(c.key, i)
    }
    const missing = COLUMNS.filter((c) => c.required && !at.has(c.key)).map((c) => c.title)
    if (missing.length) throw new RuleError(`These columns are missing: ${missing.join(', ')}`)
    return body.map((r) => ({ line: r.line, cells: Object.fromEntries(COLUMNS.map((c) => [c.key, r.cells[at.get(c.key) ?? -1] ?? ''])) as Record<Key, string> }))
  }

  private toProduct(c: Record<Key, string>, known: { suppliers: Row[]; categories: Row[]; names: Set<string> }, errors: string[]): ProductInput | undefined {
    for (const col of COLUMNS) if (col.required && !c[col.key]) errors.push(`${col.title} is empty`)
    const limits: Array<[Key, number]> = [['name', 120], ['summary', 300], ['description', 5000]]
    for (const [key, max] of limits) if (c[key].length > max) errors.push(`${key} is longer than ${max} characters`)
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    const supplier = known.suppliers.find((s) => same(s.name, c.supplier) || same(s.ref, c.supplier)), category = known.categories.find((x) => same(x.name, c.category))
    if (c.supplier && !supplier) errors.push(`Supplier "${c.supplier}" is not in your list. Add it first.`)
    if (c.category && !category) errors.push(`Category "${c.category}" does not exist`)
    const billing = BILLING[c.billing.toLowerCase()], first = parsePercent(c.commission), renewal = c.renewal ? parsePercent(c.renewal) : 0
    if (c.billing && !billing) errors.push('Billing must be one-time, monthly or annual')
    if (c.currency && !/^[A-Za-z]{3}$/.test(c.currency)) errors.push('Currency must be a 3-letter code')
    if (c.commission && !first) errors.push('Commission must be a percentage above 0, such as 20')
    if (renewal === undefined) errors.push('Renewal commission must be a percentage, such as 10')
    const type = (c.type || 'saas').toLowerCase(), brand = (c.brand || 'own').toLowerCase()
    if (!TYPES.includes(type)) errors.push(`Type must be one of: ${TYPES.join(', ')}`)
    if (!['own', 'supplier'].includes(brand)) errors.push('Brand must be "own" or "supplier"')
    if (known.names.has(c.name.toLowerCase())) errors.push('A product with this name already exists')
    if (errors.length) return undefined
    const terms = { kind: 'percent' as const, maxPeriods: null, cap: null }
    return {
      name: c.name, summary: c.summary, description: c.description, productType: type, brandMode: brand === 'own' ? 'platform' : 'supplier', salesControl: 'shared', price: c.price.replace(/[, ]/g, ''),
      features: c.features.split(/[;\n]/).map((f) => f.trim()).filter(Boolean).slice(0, 40),
      supply: { supplierId: supplier!.id, categoryId: category!.id, billing: billing!, currency: c.currency.toUpperCase(), pricingModel: 'net', netPrice: c.cost.replace(/[, ]/g, ''), whiteLabelAllowed: brand === 'own' },
      commission: [{ ...terms, key: 'first', rateBps: first!, triggers: ['first_sale'] }, ...(renewal ? [{ ...terms, key: 'renewal', rateBps: renewal, triggers: ['recurring' as const, 'renewal' as const] }] : [])],
    }
  }
}
