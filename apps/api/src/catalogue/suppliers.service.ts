import type { Row, Tx } from '@app/db'
import { Inject, Injectable } from '@nestjs/common'
import { type PayoutAccountInput, saveAccount } from '../account/account.service.ts'
import { FilesService, type Upload } from '../files/files.service.ts'
import { type Actor, Clock, Db, must, recordEvent, RuleError } from '../shared/core.ts'
import { assertHidden } from './catalogue.service.ts'

export interface SupplierInput {
  name: string; country: string; website?: string; brandWords: string[]; contactName?: string; contactEmail?: string; contactPhone?: string
  paymentTerms?: string; contractUntil?: string; notes?: string; status: 'active' | 'suspended'
}

/** Who the platform buys from. Only the desk ever sees these records, and nobody can sign in with one. */
@Injectable()
export class SuppliersService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(FilesService) private files: FilesService) {}

  async save(me: Actor, id: string | null, s: SupplierInput): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      if (await tx.row(`SELECT 1 FROM core.organizations WHERE kind = 'supplier' AND lower(name) = lower($1) AND id IS DISTINCT FROM $2`, [s.name, id])) throw new RuleError('You already have a supplier with this name')
      const org = id
        ? await must(tx.row(`SELECT * FROM core.organizations WHERE id = $1 AND kind = 'supplier' FOR UPDATE`, [id]), 'Supplier')
        : await must(tx.row(`INSERT INTO core.organizations (kind, name, country, status) VALUES ('supplier', $1, $2, 'active') RETURNING *`, [s.name, s.country]), 'Supplier')
      // A former name or website would still give the supplier away in old texts, so both stay hidden words.
      const former = [org.name !== s.name && org.name, org.website && org.website !== s.website && org.website].filter(Boolean)
      const words = [...new Set([...s.brandWords, ...former])]
      await tx.rows(`UPDATE core.organizations SET name = $2, country = $3, website = $4, brand_words = $5, status = $6 WHERE id = $1`, [org.id, s.name, s.country, s.website ?? null, words, s.status])
      await tx.rows(
        `INSERT INTO core.supplier_records (org_id, contact_name, contact_email, contact_phone, payment_terms, contract_until, notes, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (org_id) DO UPDATE SET contact_name = $2, contact_email = $3, contact_phone = $4, payment_terms = $5, contract_until = $6, notes = $7, updated_at = $8`,
        [org.id, s.contactName ?? '', s.contactEmail ?? '', s.contactPhone ?? '', s.paymentTerms ?? '', s.contractUntil ?? null, s.notes ?? '', this.clock.now()])
      // A new hidden word may already stand in a text that partners can read.
      if (id) for (const p of await this.hiddenProducts(tx, org.id)) await assertHidden(tx, p.id, [p.name, p.summary, p.description])
      await recordEvent(tx, me, { type: id ? 'supplier.changed' : 'supplier.added', subject: ['organization', org.id], supplierOrgId: org.id, summary: id ? 'Supplier details changed' : 'Supplier added' })
      return { id: org.id }
    })
  }

  list(): Promise<Row[]> {
    return this.db.system((tx) => tx.rows(
      `SELECT o.id, o.ref, o.name, o.country, o.status, r.contact_name, r.contact_email, r.contract_until,
         (SELECT count(*)::int FROM core.current_sources s JOIN core.products p ON p.id = s.product_id WHERE s.supplier_org_id = o.id) AS products,
         (SELECT status FROM core.payout_accounts a WHERE a.org_id = o.id AND a.status IN ('submitted', 'verified') ORDER BY a.status = 'verified' DESC LIMIT 1) AS account,
         ${owed('o.id')} AS money
       FROM core.organizations o LEFT JOIN core.supplier_records r ON r.org_id = o.id WHERE o.kind = 'supplier' ORDER BY o.status, o.name`))
  }

  async detail(id: string) {
    return this.db.system(async (tx) => ({
      supplier: await must(tx.row(
        `SELECT o.id, o.ref, o.name, o.country, o.website, o.brand_words, o.status, o.created_at, r.contact_name, r.contact_email, r.contact_phone, r.payment_terms, r.contract_until::text, r.notes, ${owed('o.id')} AS money
         FROM core.organizations o LEFT JOIN core.supplier_records r ON r.org_id = o.id WHERE o.id = $1 AND o.kind = 'supplier'`, [id]), 'Supplier'),
      offers: await tx.rows(
        `SELECT f.id, f.ref, f.title, f.currency, f.billing, f.pricing_model, f.net_price_minor, f.list_price_minor, f.total_commission_bps, f.white_label_allowed, f.status, f.created_at, p.id AS product_id, p.name AS product_name, p.status AS product_status, pr.price_minor
         FROM core.supplier_offers f LEFT JOIN core.current_sources s ON s.offer_id = f.id LEFT JOIN core.products p ON p.id = s.product_id LEFT JOIN core.current_prices pr ON pr.product_id = p.id
         WHERE f.supplier_org_id = $1 ORDER BY p.id IS NULL, f.created_at DESC`, [id]),
      // One row per thing bought: what the customer paid for it, and what it cost.
      purchases: await tx.rows(
        `SELECT y.id, y.created_at, y.currency, y.amount_minor, y.base_minor, y.status, y.release_after, y.explanation, po.ref AS payout_ref, po.paid_at, o.ref AS order_ref, o.opportunity_id, p.name AS product_name, l.company_name AS customer_name, i.ref AS invoice_ref
         FROM core.payables y JOIN core.orders o ON o.id = y.order_id JOIN core.products p ON p.id = o.product_id JOIN core.opportunities d ON d.id = o.opportunity_id JOIN core.leads l ON l.id = d.lead_id
         JOIN core.invoices i ON i.id = y.invoice_id LEFT JOIN core.payouts po ON po.id = y.payout_id
         WHERE y.org_id = $1 AND y.kind = 'supplier' ORDER BY y.created_at DESC, y.id LIMIT 500`, [id]),
      payouts: await tx.rows(`SELECT id, ref, currency, amount_minor, tax_minor, status, bank_reference, created_at, paid_at FROM core.payouts WHERE org_id = $1 ORDER BY created_at DESC`, [id]),
      accounts: await tx.rows(`SELECT id, method, holder, institution, country, hint, status, created_at FROM core.payout_accounts WHERE org_id = $1 AND status <> 'replaced' ORDER BY created_at DESC`, [id]),
      files: await tx.rows(`SELECT f.id, f.label, f.mime, f.size, f.created_at, u.name AS added_by FROM core.files f LEFT JOIN core.users u ON u.id = f.user_id WHERE f.supplier_org_id = $1 ORDER BY f.created_at DESC`, [id]),
      events: await tx.rows(`SELECT id::text, at, summary FROM core.domain_events WHERE subject_type = 'organization' AND subject_id = $1 ORDER BY id DESC LIMIT 20`, [id]),
    }))
  }

  async addFile(me: Actor, id: string, u: Upload): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.organizations WHERE id = $1 AND kind = 'supplier'`, [id]), 'Supplier')
      const file = await this.files.store(tx, u, { orgId: me.orgId, userId: me.userId, purpose: 'contract', supplierId: id })
      await recordEvent(tx, me, { type: 'supplier.file_added', subject: ['organization', id], supplierOrgId: id, summary: 'Supplier document added', details: { label: u.label } })
      return { id: file }
    })
  }

  async addAccount(me: Actor, id: string, a: PayoutAccountInput): Promise<void> {
    await this.db.system(async (tx) => {
      const org = await must(tx.row(`SELECT name FROM core.organizations WHERE id = $1 AND kind = 'supplier'`, [id]), 'Supplier')
      await saveAccount(tx, this.clock, me, { id, name: org.name }, a)
      await tx.rows(`UPDATE core.tasks SET status = 'done', done_by = $2, done_at = now() WHERE dedupe_key = $1 AND status = 'open'`, [`add-account:${id}`, me.userId])
    })
  }

  private hiddenProducts(tx: Tx, supplierId: string): Promise<Row[]> {
    return tx.rows(`SELECT DISTINCT p.id, p.name, p.summary, p.description FROM core.products p JOIN core.product_sources s ON s.product_id = p.id JOIN core.supplier_offers f ON f.id = s.offer_id WHERE f.supplier_org_id = $1 AND p.brand_mode = 'platform'`, [supplierId])
  }
}

/** What a supplier has been and will be paid, per currency. */
const owed = (org: string) => `(SELECT coalesce(jsonb_object_agg(currency, jsonb_build_object('waiting', waiting, 'payable', payable, 'paid', paid, 'held', held)), '{}') FROM (
  SELECT y.currency, coalesce(sum(y.amount_minor) FILTER (WHERE y.status IN ('pending', 'approved')), 0)::text AS waiting, coalesce(sum(y.amount_minor) FILTER (WHERE y.status IN ('payable', 'processing')), 0)::text AS payable,
    coalesce(sum(y.amount_minor) FILTER (WHERE y.status IN ('paid', 'clawed_back')), 0)::text AS paid, coalesce(sum(y.amount_minor) FILTER (WHERE y.status IN ('on_hold', 'disputed')), 0)::text AS held
  FROM core.payables y WHERE y.org_id = ${org} GROUP BY y.currency) t)`
