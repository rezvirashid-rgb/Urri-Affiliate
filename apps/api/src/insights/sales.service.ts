import type { Row, Tx } from '@app/db'
import { Inject, Injectable } from '@nestjs/common'
import { Db } from '../shared/core.ts'
import { toCsv } from './insights.service.ts'

export const GROUPS = ['partner', 'customer', 'product', 'supplier'] as const
export interface SalesFilter { from?: string; to?: string; partner?: string; customer?: string; product?: string; supplier?: string; by?: (typeof GROUPS)[number] }

/**
 * One row for each customer payment. The amounts are summed from the ledger, so the report cannot disagree with the books.
 * A refund is taken off the sale it belongs to, whenever it happened: price − refund − cost − commission − fee = profit.
 */
const SALES = `WITH books AS (
  SELECT coalesce(r.payment_id, t.source_id) AS payment_id,
    -coalesce(sum(l.amount_minor) FILTER (WHERE l.account = 'tax_payable'), 0) AS tax,
    -coalesce(sum(l.amount_minor) FILTER (WHERE l.account IN ('supplier_held', 'supplier_released')), 0) AS cost,
    -coalesce(sum(l.amount_minor) FILTER (WHERE l.account IN ('partner_held', 'partner_released')), 0) AS commission,
    -coalesce(sum(l.amount_minor) FILTER (WHERE l.account = 'platform_margin'), 0) AS margin,
    coalesce(sum(l.amount_minor) FILTER (WHERE l.account = 'gateway_fees'), 0) AS fee
  FROM core.ledger_transactions t JOIN core.ledger_entries l ON l.transaction_id = t.id LEFT JOIN core.refunds r ON t.kind = 'refund' AND r.id = t.source_id
  WHERE t.kind IN ('payment', 'refund') GROUP BY 1
), owed AS (
  SELECT payment_id, coalesce(sum(amount_minor) FILTER (WHERE kind = 'supplier'), 0) AS supplier, coalesce(sum(amount_minor) FILTER (WHERE kind = 'commission'), 0) AS partner
  FROM core.payables WHERE payment_id IS NOT NULL AND status NOT IN ('paid', 'reversed', 'clawed_back') GROUP BY 1
), sales AS (
  SELECT m.id, m.received_at AS at, i.ref AS invoice_ref, i.trigger, i.currency, d.id AS deal_id, d.ref AS deal_ref, c.id AS customer_id, c.name AS customer, p.id AS product_id, p.name AS product,
    po.id AS partner_id, po.name AS partner, so.id AS supplier_id, so.name AS supplier,
    i.base_minor AS price, (i.base_minor - b.cost - b.commission - b.margin)::bigint AS refund, b.tax::bigint AS tax, b.cost::bigint AS cost, b.commission::bigint AS commission, b.fee::bigint AS fee, (b.margin - b.fee)::bigint AS profit,
    coalesce(y.supplier, 0)::bigint AS supplier_owed, coalesce(y.partner, 0)::bigint AS partner_owed
  FROM core.payments m JOIN books b ON b.payment_id = m.id JOIN core.invoices i ON i.id = m.invoice_id JOIN core.orders o ON o.id = i.order_id JOIN core.opportunities d ON d.id = o.opportunity_id
    JOIN core.customers c ON c.id = o.customer_id JOIN core.products p ON p.id = o.product_id JOIN core.organizations po ON po.id = d.partner_org_id
    JOIN core.supplier_offers f ON f.id = i.offer_id JOIN core.organizations so ON so.id = f.supplier_org_id LEFT JOIN owed y ON y.payment_id = m.id
  WHERE m.applied AND ($1::date IS NULL OR m.received_at >= $1::date) AND ($2::date IS NULL OR m.received_at < $2::date + 1)
    AND ($3::uuid IS NULL OR po.id = $3) AND ($4::uuid IS NULL OR c.id = $4) AND ($5::uuid IS NULL OR p.id = $5) AND ($6::uuid IS NULL OR so.id = $6)
)`
const SUMS = `count(*)::int AS sales, sum(price)::bigint AS price, sum(refund)::bigint AS refund, sum(tax)::bigint AS tax, sum(cost)::bigint AS cost, sum(commission)::bigint AS commission, sum(fee)::bigint AS fee, sum(profit)::bigint AS profit, sum(supplier_owed)::bigint AS supplier_owed, sum(partner_owed)::bigint AS partner_owed`
const LINES = 200
const values = (f: SalesFilter) => [f.from, f.to, f.partner, f.customer, f.product, f.supplier].map((v) => v ?? null)

/** Who sold what to whom, what each sale cost and what is left. For the desk only. */
@Injectable()
export class SalesService {
  constructor(@Inject(Db) private db: Db) {}

  report(f: SalesFilter) {
    const v = values(f), by = f.by ?? 'partner', narrowed = !!(f.partner || f.customer || f.product || f.supplier)
    return this.db.system(async (tx) => ({
      totals: await tx.rows(`${SALES} SELECT currency, ${SUMS}, count(DISTINCT customer_id)::int AS customers FROM sales GROUP BY currency ORDER BY currency`, v),
      // Money that belongs to no single sale. Left out when the report is narrowed to one partner, customer, product or supplier.
      other: narrowed ? [] : await this.other(tx, f),
      groups: await tx.rows(`${SALES} SELECT ${by}_id AS id, ${by} AS name, currency, ${SUMS}, count(DISTINCT customer_id)::int AS customers FROM sales GROUP BY 1, 2, 3 ORDER BY currency, sum(price - refund) DESC, 2`, v),
      lines: await tx.rows(`${SALES} SELECT * FROM sales ORDER BY at DESC, id LIMIT ${LINES}`, v),
      choices: {
        partner: await tx.rows(`SELECT DISTINCT o.id, o.name FROM core.organizations o JOIN core.opportunities d ON d.partner_org_id = o.id WHERE d.stage_type = 'won' ORDER BY o.name`),
        customer: await tx.rows(`SELECT id, name FROM core.customers ORDER BY name`),
        product: await tx.rows(`SELECT id, name FROM core.products ORDER BY name`),
        supplier: await tx.rows(`SELECT id, name FROM core.organizations WHERE kind = 'supplier' ORDER BY name`),
      },
    }))
  }

  private other(tx: Tx, f: SalesFilter): Promise<Row[]> {
    return tx.rows(
      `SELECT t.currency, coalesce(sum(-l.amount_minor) FILTER (WHERE t.kind = 'milestone'), 0)::bigint AS steps, coalesce(sum(-l.amount_minor) FILTER (WHERE t.kind = 'fee'), 0)::bigint AS plans, coalesce(sum(-l.amount_minor) FILTER (WHERE t.kind = 'unapplied_payment'), 0)::bigint AS extra_fees, sum(-l.amount_minor)::bigint AS total
       FROM core.ledger_transactions t JOIN core.ledger_entries l ON l.transaction_id = t.id
       WHERE l.account IN ('platform_margin', 'gateway_fees') AND t.kind NOT IN ('payment', 'refund') AND ($1::date IS NULL OR t.posted_at >= $1::date) AND ($2::date IS NULL OR t.posted_at < $2::date + 1)
       GROUP BY t.currency ORDER BY t.currency`, [f.from ?? null, f.to ?? null])
  }

  async csv(f: SalesFilter): Promise<string> {
    return toCsv(await this.db.system((tx) => tx.rows(
      `${SALES} SELECT at AS date, invoice_ref AS invoice, deal_ref AS deal, customer, product, partner AS sold_by, supplier, currency, price AS price_before_tax, refund, tax, cost AS supplier_cost, commission AS partner_commission, fee AS payment_fee, profit, supplier_owed AS still_owed_to_supplier, partner_owed AS still_owed_to_partner FROM sales ORDER BY at, id`, values(f))))
  }
}
