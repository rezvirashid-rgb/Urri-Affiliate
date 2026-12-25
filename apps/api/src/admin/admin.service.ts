import { Inject, Injectable } from '@nestjs/common'
import { money } from '../catalogue/policy.ts'
import { type Actor, Clock, Db, must, notify, recordEvent, RuleError } from '../shared/core.ts'

/** Rules and prices of the marketplace itself. Every change is recorded with who made it. */
@Injectable()
export class AdminService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  async decideVerification(me: Actor, orgId: string, status: 'verified' | 'rejected', note?: string): Promise<void> {
    if (status === 'rejected' && !note) throw new RuleError('Tell them what is missing')
    await this.db.system(async (tx) => {
      await must(tx.row(`UPDATE core.organizations SET verification = $2, verification_note = $3 WHERE id = $1 AND verification = 'submitted' RETURNING id`, [orgId, status, note ?? null]), 'Business waiting for a check')
      await tx.rows(`UPDATE core.tasks SET status = 'done', done_by = $2, done_at = now() WHERE starts_with(dedupe_key, $1) AND status = 'open'`, [`verify:${orgId}:`, me.userId])
      await notify(tx, { orgId, action: 'account', title: status === 'verified' ? 'Your business is verified' : 'Your documents could not be accepted. Open your account to see why.', place: 'account', email: true })
      await recordEvent(tx, me, { type: `organization.${status === 'verified' ? 'verified' : 'verification_rejected'}`, subject: ['organization', orgId], summary: `Business check: ${status}`, details: { note } })
    })
  }
  async setTerms(me: Actor, orgId: string, t: { planId: string; withholdingBps: number }): Promise<void> {
    await this.db.system(async (tx) => {
      const o = await must(tx.row(`SELECT kind, plan_id, withholding_bps FROM core.organizations WHERE id = $1 FOR UPDATE`, [orgId]), 'Organization')
      const plan = await must(tx.row(`SELECT id, name FROM core.plans WHERE id = $1 AND kind = $2 AND active`, [t.planId, o.kind]), 'Plan')
      // A plan is charged from the day it starts, so choosing the same plan again must not restart it.
      await tx.rows(`UPDATE core.organizations SET plan_since = CASE WHEN plan_id IS DISTINCT FROM $2 THEN $4 ELSE plan_since END, plan_id = $2, withholding_bps = $3 WHERE id = $1`, [orgId, plan.id, t.withholdingBps, this.clock.now()])
      if (o.plan_id !== plan.id) await notify(tx, { orgId, action: 'account', title: `Your plan is now ${plan.name}`, place: 'account', email: true })
      await recordEvent(tx, me, { type: 'organization.terms_changed', subject: ['organization', orgId], summary: 'Plan or withholding tax changed', details: { from: { planId: o.plan_id, withholdingBps: o.withholding_bps }, to: t } })
    })
  }

  async savePlan(me: Actor, p: { id?: string; name: string; monthly: string; currency: string; maxProducts: number | null; maxTeam: number | null; apiAccess: boolean; active: boolean }): Promise<void> {
    await this.db.system(async (tx) => {
      const v = [p.name, money(p.monthly, p.currency), p.currency, p.maxProducts, p.maxTeam, p.apiAccess, p.active]
      if (p.id) {
        const old = await must(tx.row(`SELECT is_default FROM core.plans WHERE id = $1`, [p.id]), 'Plan')
        if (old.is_default && !p.active) throw new RuleError('The standard plan must stay active')
        await tx.rows(`UPDATE core.plans SET name = $1, monthly_minor = $2, currency = $3, max_products = $4, max_team = $5, api_access = $6, active = $7 WHERE id = $8`, [...v, p.id])
      } else if (!(await tx.row(`INSERT INTO core.plans (name, monthly_minor, currency, max_products, max_team, api_access, active, kind) VALUES ($1, $2, $3, $4, $5, $6, $7, 'partner') ON CONFLICT DO NOTHING RETURNING id`, v))) throw new RuleError('A plan with this name already exists')
      await recordEvent(tx, me, { type: 'plan.saved', subject: ['organization', me.orgId], summary: `Plan "${p.name}" saved`, details: { ...p } })
    })
  }
  async saveTaxRate(me: Actor, t: { country: string; rateBps: number; note: string }): Promise<void> {
    await this.db.system(async (tx) => {
      await tx.rows(`INSERT INTO core.tax_rates (country, rate_bps, note) VALUES ($1, $2, $3) ON CONFLICT (country) DO UPDATE SET rate_bps = $2, note = $3`, [t.country, t.rateBps, t.note])
      await recordEvent(tx, me, { type: 'tax_rate.saved', subject: ['organization', me.orgId], summary: `Tax rate for ${t.country} saved`, details: { ...t } })
    })
  }
  async removeTaxRate(me: Actor, country: string): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`DELETE FROM core.tax_rates WHERE country = $1 RETURNING country`, [country]), 'Tax rate')
      await recordEvent(tx, me, { type: 'tax_rate.removed', subject: ['organization', me.orgId], summary: `Tax rate for ${country} removed` })
    })
  }
  async saveMinimum(me: Actor, currency: string, minimum: string): Promise<void> {
    await this.db.system(async (tx) => {
      await tx.rows(`INSERT INTO core.currency_rules (currency, min_payout_minor) VALUES ($1, $2) ON CONFLICT (currency) DO UPDATE SET min_payout_minor = $2`, [currency, money(minimum, currency)])
      await recordEvent(tx, me, { type: 'payout_minimum.saved', subject: ['organization', me.orgId], summary: `Smallest payout in ${currency} saved`, details: { minimum } })
    })
  }
  async saveTemplate(me: Actor, key: string, subject: string, body: string): Promise<void> {
    await this.db.system(async (tx) => {
      const old = await must(tx.row(`SELECT subject, body FROM core.message_templates WHERE key = $1 FOR UPDATE`, [key]), 'Message template')
      // Without its link, a message such as a quote or a new password is useless.
      if (old.body.includes('{link}') && !body.includes('{link}')) throw new RuleError('Keep {link} in the text, or the reader cannot open the page')
      await tx.rows(`UPDATE core.message_templates SET subject = $2, body = $3 WHERE key = $1`, [key, subject, body])
      await recordEvent(tx, me, { type: 'template.saved', subject: ['organization', me.orgId], summary: `Message "${key}" changed`, details: { before: old } })
    })
  }
  async retry(outboxId: string): Promise<void> {
    await this.db.system((tx) => tx.rows(`UPDATE core.tasks SET status = 'done', done_at = now() WHERE status = 'open' AND dedupe_key LIKE 'outbox:' || $1 || ':%'`, [outboxId]))
    await must(this.db.system((tx) => tx.row(`UPDATE core.outbox SET status = 'queued', attempts = 0, next_try_at = now() WHERE id = $1 AND status = 'failed' RETURNING id`, [outboxId])), 'Failed message')
  }
}
