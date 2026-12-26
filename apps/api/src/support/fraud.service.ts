import { credit, debit, post } from '../billing/ledger.ts'
import { formatMoney } from '@app/domain'
import type { Tx } from '@app/db'
import { Inject, Injectable } from '@nestjs/common'
import { unseal } from '../shared/secrets.ts'
import { type Actor, Clock, Db, must, notify, recordEvent, RuleError, setting } from '../shared/core.ts'

/** Records a code that did not work. A limit keeps someone inventing codes from filling the table. */
export async function badCode(tx: Tx, code: string, day: Date): Promise<void> {
  await tx.rows(`INSERT INTO core.bad_codes (code, day, reason) SELECT $1, $2, CASE WHEN EXISTS (SELECT 1 FROM core.referral_links WHERE code = $1) OR EXISTS (SELECT 1 FROM core.referral_codes WHERE code = upper($1)) THEN 'ended' ELSE 'unknown' END
    WHERE (SELECT count(*) FROM core.bad_codes WHERE day = $2::date) < 500 ON CONFLICT (code, day) DO UPDATE SET tries = core.bad_codes.tries + 1`, [code.slice(0, 40), day])
}

/** What may be abuse, for a person to judge. Nothing here blocks anyone by itself; opening a case pauses payouts. */
@Injectable()
export class FraudService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  async overview() {
    const now = this.clock.now()
    return this.db.system(async (tx) => ({
      leads: await tx.rows(`SELECT l.id, l.ref, l.company_name, l.risks, l.status, o.name AS partner_name, o.id AS partner_id FROM core.leads l JOIN core.organizations o ON o.id = l.partner_org_id
        WHERE cardinality(l.risks) > 0 AND l.status <> 'rejected' ORDER BY l.submitted_at DESC LIMIT 100`),
      // Many visits and hardly anyone asking is how automated traffic looks. A shared network can look the same.
      links: await tx.rows(`SELECT l.id, l.code, o.name AS partner_name, o.id AS partner_id, v.visits, v.busiest, (SELECT count(*)::int FROM core.enquiries e WHERE e.link_id = l.id) AS enquiries
        FROM core.referral_links l JOIN core.organizations o ON o.id = l.partner_org_id
        JOIN (SELECT link_id, sum(visits)::int AS visits, max(visits)::int AS busiest FROM core.link_visits WHERE day > $1::date - 30 GROUP BY link_id) v ON v.link_id = l.id
        WHERE v.visits >= 100 AND (SELECT count(*) FROM core.enquiries e WHERE e.link_id = l.id) * 100 < v.visits ORDER BY v.visits DESC`, [now]),
      codes: await tx.rows(`SELECT code, reason, sum(tries)::int AS tries, max(day) AS last_day FROM core.bad_codes WHERE day > $1::date - 30 GROUP BY code, reason ORDER BY tries DESC, last_day DESC LIMIT 50`, [now]),
      related: await this.related(tx),
      cases: await tx.rows(`SELECT c.id, c.subject, c.outcome, c.opened_at, c.closed_at, o.id AS org_id, o.name AS org_name, u.name AS opened_by_name,
        coalesce((SELECT json_agg(json_build_object('body', n.body, 'name', nu.name, 'at', n.created_at) ORDER BY n.id) FROM core.fraud_notes n JOIN core.users nu ON nu.id = n.created_by WHERE n.case_id = c.id), '[]') AS notes
        FROM core.fraud_cases c JOIN core.organizations o ON o.id = c.org_id JOIN core.users u ON u.id = c.opened_by ORDER BY c.outcome IS NOT NULL, c.opened_at DESC`),
      // Paid commission of a partner found to have abused the programme, not yet taken back.
      recoverable: await tx.rows(`SELECT y.id, y.org_id, y.currency, (y.amount_minor + coalesce((SELECT sum(r.amount_minor) FROM core.payables r WHERE r.reverses_id = y.id), 0))::bigint AS amount_minor, i.ref AS invoice_ref, y.created_at
        FROM core.payables y LEFT JOIN core.invoices i ON i.id = y.invoice_id
        WHERE y.kind = 'commission' AND y.status = 'paid' AND y.amount_minor > 0 AND EXISTS (SELECT 1 FROM core.fraud_cases c WHERE c.org_id = y.org_id AND c.outcome = 'confirmed')
          AND y.amount_minor + coalesce((SELECT sum(r.amount_minor) FROM core.payables r WHERE r.reverses_id = y.id), 0) > 0 ORDER BY y.created_at`),
      partners: await tx.rows(`SELECT id, name FROM core.organizations WHERE kind = 'partner' ORDER BY name`),
    }))
  }

  /** Accounts of different people that share a payout account, a phone number or a website. */
  private async related(tx: Tx): Promise<Array<{ what: string; names: string }>> {
    const marks = new Map<string, Map<string, string>>()
    const mark = (what: string, value: string | null | undefined, org: { id: string; name: string }) => {
      const key = value?.toLowerCase().replace(/[^a-z0-9.]/g, '')
      if (key && key.length >= 5) marks.set(`${what}|${key}`, (marks.get(`${what}|${key}`) ?? new Map()).set(org.id, org.name))
    }
    for (const a of await tx.rows(`SELECT a.details_encrypted, o.id, o.name FROM core.payout_accounts a JOIN core.organizations o ON o.id = a.org_id AND o.kind = 'partner' WHERE a.status <> 'removed'`))
      mark('Same payout account', unseal<{ accountNumber: string }>(a.details_encrypted, a.id as string).accountNumber, a as never)
    for (const p of await tx.rows(`SELECT DISTINCT ON (u.id) u.phone, o.id, o.name FROM core.users u JOIN core.memberships m ON m.user_id = u.id JOIN core.organizations o ON o.id = m.org_id AND o.kind = 'partner' WHERE u.phone IS NOT NULL ORDER BY u.id, o.created_at`))
      mark('Same phone number', p.phone, p as never)
    for (const o of await tx.rows(`SELECT id, name, website FROM core.organizations WHERE kind = 'partner' AND website IS NOT NULL`))
      mark('Same website', String(o.website).replace(/^https?:\/\/(www\.)?/i, '').split('/')[0], o as never)
    if ((await setting(tx, 'device_matching'))) {
      for (const d of await tx.rows(`SELECT encode(d.mark_hash, 'hex') AS mark, o.id, o.name FROM core.device_marks d JOIN core.memberships m ON m.user_id = d.user_id JOIN core.organizations o ON o.id = m.org_id AND o.kind = 'partner'`)) mark('Same device', d.mark, d as never)
    }
    return [...marks].filter(([, orgs]) => orgs.size > 1).map(([key, orgs]) => ({ what: key.split('|')[0]!, names: [...orgs.values()].sort().join(', ') }))
  }

  async open(me: Actor, orgId: string, subject: string): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.organizations WHERE id = $1 AND kind = 'partner'`, [orgId]), 'Partner')
      if (await tx.row(`SELECT 1 WHERE core.under_review($1)`, [orgId])) throw new RuleError('This partner already has an open case')
      const c = await must(tx.row(`INSERT INTO core.fraud_cases (org_id, subject, opened_by, opened_at) VALUES ($1, $2, $3, $4) RETURNING id`, [orgId, subject, me.userId, this.clock.now()]), 'Case')
      await notify(tx, { orgId, action: 'money', category: 'earnings', place: 'money', title: 'Payouts are paused while we check some activity on your account', email: true })
      await recordEvent(tx, me, { type: 'fraud.case_opened', subject: ['organization', orgId], summary: 'Case opened, payouts paused' })
      return { id: c.id as string }
    })
  }
  async note(me: Actor, id: string, body: string): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.fraud_cases WHERE id = $1 AND outcome IS NULL`, [id]), 'Open case')
      await tx.rows(`INSERT INTO core.fraud_notes (case_id, body, created_by, created_at) VALUES ($1, $2, $3, $4)`, [id, body, me.userId, this.clock.now()])
    })
  }
  async close(me: Actor, id: string, outcome: 'cleared' | 'confirmed', reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`UPDATE core.fraud_cases SET outcome = $2, closed_by = $3, closed_at = $4 WHERE id = $1 AND outcome IS NULL RETURNING org_id`, [id, outcome, me.userId, this.clock.now()]), 'Open case')
      await tx.rows(`INSERT INTO core.fraud_notes (case_id, body, created_by, created_at) VALUES ($1, $2, $3, $4)`, [id, reason, me.userId, this.clock.now()])
      await notify(tx, { orgId: c.org_id, action: 'money', category: 'earnings', place: 'money', title: outcome === 'cleared' ? 'The check is finished and payouts continue' : 'The check is finished. We will write to you about the amounts concerned.', email: true })
      await recordEvent(tx, me, { type: 'fraud.case_closed', subject: ['organization', c.org_id], summary: `Case closed: ${outcome}` })
    })
  }
  /** The desk looked at the warnings and found nothing wrong. They stay in the history. */
  /** Takes paid commission back. It comes off the partner's later payouts, and the partner sees why. */
  async recover(me: Actor, caseId: string, payableId: string, reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`SELECT org_id FROM core.fraud_cases WHERE id = $1 AND outcome = 'confirmed'`, [caseId]), 'Confirmed case')
      const y = await must(tx.row(`SELECT * FROM core.payables WHERE id = $1 AND org_id = $2 AND kind = 'commission' AND status = 'paid' AND amount_minor > 0 FOR UPDATE`, [payableId, c.org_id]), 'Paid commission')
      const left = BigInt(y.amount_minor) + BigInt((await must(tx.row(`SELECT coalesce(sum(amount_minor), 0)::bigint AS n FROM core.payables WHERE reverses_id = $1`, [y.id]), 'Commission')).n)
      if (left <= 0n) throw new RuleError('This has already been taken back')
      const now = this.clock.now()
      const back = await must(tx.row(`INSERT INTO core.payables (kind, org_id, entity_id, currency, order_id, invoice_id, payment_id, entitlement_id, component_key, base_minor, amount_minor, explanation, release_after, released, status, reverses_id, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, true, 'payable', $14, $15) RETURNING id`,
        [y.kind, y.org_id, y.entity_id, y.currency, y.order_id, y.invoice_id, y.payment_id, y.entitlement_id, y.component_key, y.base_minor, -left, `Taken back after a check: ${reason}`, y.release_after, y.id, now]), 'Recovery')
      await post(tx, { entityId: y.entity_id, currency: y.currency, kind: 'recovery', sourceId: back.id, at: now }, [debit('partner_released', left, y.org_id), credit('platform_margin', left)])
      await notify(tx, { orgId: y.org_id, action: 'money', category: 'earnings', place: 'money', title: `${formatMoney(left, y.currency)} will come off your next payouts: ${reason}`, email: true })
      await recordEvent(tx, me, { type: 'fraud.money_recovered', subject: ['organization', y.org_id], summary: `Commission taken back: ${reason}`, details: { payableId: y.id, amount: String(left) } })
    })
  }

  async clearFlags(me: Actor, leadId: string, reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const l = await must(tx.row(`SELECT risks FROM core.leads WHERE id = $1 AND cardinality(risks) > 0 FOR UPDATE`, [leadId]), 'Flagged lead')
      await tx.rows(`UPDATE core.leads SET risks = '{}' WHERE id = $1`, [leadId])
      await recordEvent(tx, me, { type: 'lead.flags_cleared', subject: ['lead', leadId], summary: 'Warnings cleared', details: { reason, warnings: l.risks } })
    })
  }
}
