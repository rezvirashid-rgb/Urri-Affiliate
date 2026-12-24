import type { Database } from '@app/db'
import { hashPassword } from './identity/identity.service.ts'

/** Records the platform cannot run without. Safe to run again: existing rows are left alone. */
export async function loadReference(db: Database, admin: { name: string; email: string; password: string }, platformName: string): Promise<void> {
  const password = await hashPassword(admin.password)
  await db.system(async (tx) => {
    const settings: Array<[string, number, string]> = [
      ['min_margin_bps', 500, 'Minimum platform margin (basis points, 100 = 1%)'],
      ['gateway_allowance_bps', 300, 'Allowance for payment gateway fees (basis points)'],
      ['refund_hold_days', 30, 'Days to hold money after payment'],
      ['supplier_response_days', 3, 'Working days for a supplier to answer a lead'],
      ['lead_protection_days', 90, 'Days a lead stays protected without activity'],
      ['lead_protection_max_days', 180, 'Longest a lead can stay protected'],
    ]
    for (const [i, [key, value, label]] of settings.entries()) await tx.rows(`INSERT INTO core.settings VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [key, value, label, i])

    await tx.rows(`INSERT INTO core.legal_entities (code, name, countries, currencies) VALUES
      ('BD', $1 || ' Bangladesh', '{BD}', '{BDT}'), ('INTL', $1 || ' International', NULL, '{USD,EUR,GBP,SGD,AED,INR,AUD,CAD,JPY}') ON CONFLICT DO NOTHING`, [platformName])

    const categories: Array<[slug: string, name: string, regulated: boolean, disclose: boolean]> = [
      ['software', 'Business software', false, false], ['services', 'Professional services', false, false], ['marketing', 'Marketing and creative', false, false], ['logistics', 'Logistics and supply chain', false, false],
      ['travel', 'Travel and hospitality', false, false], ['training', 'Training and education', false, false], ['equipment', 'Machinery and equipment', false, true], ['goods', 'Consumer and packaged goods', false, true],
      ['healthcare', 'Healthcare', true, true], ['insurance', 'Insurance', true, true], ['finance', 'Financial services', true, true],
    ]
    for (const c of categories) await tx.rows(`INSERT INTO core.categories (slug, name, regulated, must_disclose_supplier) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, c)

    await tx.rows(`INSERT INTO core.agreements (version, body) VALUES (1, $1) ON CONFLICT DO NOTHING`, [
      'DRAFT FOR LEGAL REVIEW. You sell as an independent partner. Commission is paid on money received from the customer, under the terms shown when you register a lead. Those terms stay the same for that customer even if later terms change. Commission ends when the customer stops paying, the order is cancelled, or this agreement is ended for breach. Refunds reduce commission. Keep customer contact and sales activity on the platform. Your right to commission cannot be transferred.'])

    if (await tx.row(`SELECT 1 FROM core.organizations WHERE kind = 'platform'`)) return
    const org = (await tx.row(`INSERT INTO core.organizations (kind, name, country, status) VALUES ('platform', $1, 'BD', 'active') RETURNING id`, [platformName]))!
    const user = (await tx.row(`INSERT INTO core.users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id`, [admin.email, admin.name, password]))!
    await tx.rows(`INSERT INTO core.memberships VALUES ($1, $2, 'admin')`, [user.id, org.id])
  })
}
