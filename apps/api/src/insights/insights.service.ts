import type { Row, Tx } from '@app/db'
import { addDays, addMonths, calculateCommission, expectedValue, exponentOf, formatMoney, monthToDate, pace, percentOf, periodBefore, type StageType, unusual } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { healthOf } from '../customers/accounts.service.ts'
import { readPolicy } from '../catalogue/policy.ts'
import { type Actor, Clock, Db, recordEvent, RuleError } from '../shared/core.ts'

export interface Range { from?: string; to?: string }
const REVENUE_MONTHS = 12
const month = (d: Date) => d.toISOString().slice(0, 7)
/** An open deal nobody has touched for this long is worth a look. */
const STALLED_DAYS = 14
export const TARGETS = ['sales', 'margin', 'won'] as const
export type Metric = (typeof TARGETS)[number]
/** What happened on the platform between two moments. Amounts stay apart by currency. */
const FIGURES = {
  sales: `SELECT currency, sum(base_minor - refunded_minor * base_minor / total_minor)::bigint AS amount FROM core.invoices WHERE paid_at >= $1 AND paid_at < $2 AND total_minor > 0 GROUP BY 1 ORDER BY 1`,
  margin: `SELECT t.currency, (-sum(l.amount_minor))::bigint AS amount FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id WHERE l.account = 'platform_margin' AND t.posted_at >= $1 AND t.posted_at < $2 GROUP BY 1 ORDER BY 1`,
  counts: `SELECT (SELECT count(*)::int FROM core.opportunities WHERE stage_type = 'won' AND closed_at >= $1 AND closed_at < $2) AS won, (SELECT count(*)::int FROM core.leads WHERE submitted_at >= $1 AND submitted_at < $2) AS leads`,
}
export interface Figures { sales: Row[]; margin: Row[]; won: number; leads: number }
export interface Insight { key: string; title: string; detail: string; href: string }
const SENT = `status IN ('sent', 'viewed', 'accepted', 'declined', 'expired')`

/** Numbers for partners, taken from their own views, and for the desk. Amounts are never added across currencies. */
@Injectable()
export class InsightsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}
  private read<T>(me: Actor, work: (tx: Tx) => Promise<T>) { return this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, work) }
  private since(): Date { const n = this.clock.now(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - REVENUE_MONTHS + 1, 1)) }

  async partner(me: Actor, range: Range = {}) {
    const [from, to] = this.span(range), now = this.clock.now()
    // Totals cover the chosen dates, or everything when none are chosen.
    const all = [range.from ? from : new Date(0), to]
    const made = 'WHERE submitted_at BETWEEN $1 AND $2'
    return this.read(me, async (tx) => {
      const open = await tx.rows(`SELECT d.id, d.ref, d.customer_name, d.product_name, d.currency, d.stage_type, d.expected_value_minor, d.expected_close, d.my_share_bps, d.last_activity_at, p.price_minor, p.components FROM partner_api.deals d LEFT JOIN partner_api.products p ON p.id = d.product_id WHERE d.stage_type NOT IN ('won', 'lost')`)
      return {
        funnel: await tx.row(`SELECT (SELECT count(*)::int FROM partner_api.leads ${made}) AS leads, (SELECT count(*)::int FROM partner_api.leads ${made} AND status = 'accepted') AS accepted, (SELECT count(DISTINCT opportunity_id)::int FROM partner_api.demos WHERE status = 'completed' AND kind = 'demo' AND opportunity_id IN (SELECT id FROM partner_api.deals ${made})) AS demos,
          (SELECT count(DISTINCT opportunity_id)::int FROM partner_api.quotes WHERE ${SENT} AND opportunity_id IN (SELECT id FROM partner_api.deals ${made})) AS quotes, (SELECT count(*)::int FROM partner_api.deals ${made} AND stage_type = 'won') AS won, (SELECT count(*)::int FROM partner_api.deals ${made} AND stage_type = 'lost') AS lost`, all),
        forecast: this.forecast(open, now),
        revenue: await tx.rows(`SELECT to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, currency, sum(base_minor)::bigint AS amount FROM partner_api.sales WHERE paid_at BETWEEN $1 AND $2 GROUP BY 1, 2 ORDER BY 1`, [from, to]),
        commission: await tx.rows(`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, currency, sum(amount_minor)::bigint AS amount FROM partner_api.earnings WHERE kind <> 'fee' AND created_at BETWEEN $1 AND $2 GROUP BY 1, 2 ORDER BY 1`, [from, to]),
        lifetime: await tx.rows(`SELECT currency, sum(amount_minor)::bigint AS earned, coalesce(sum(amount_minor) FILTER (WHERE trigger IN ('recurring', 'renewal')), 0)::bigint AS recurring FROM partner_api.earnings WHERE kind <> 'fee' AND created_at BETWEEN $1 AND $2 GROUP BY currency ORDER BY currency`, all),
        products: await tx.rows(`SELECT d.product_name AS name, count(*)::int AS deals, count(*) FILTER (WHERE d.stage_type = 'won')::int AS won, d.currency, coalesce((SELECT sum(s.base_minor) FROM partner_api.sales s WHERE s.product_name = d.product_name AND s.currency = d.currency AND s.paid_at BETWEEN $1 AND $2), 0)::bigint AS revenue FROM partner_api.deals d WHERE d.submitted_at BETWEEN $1 AND $2 AND d.mine GROUP BY d.product_name, d.currency ORDER BY won DESC, deals DESC`, all),
        renewals: await tx.rows(`SELECT o.opportunity_id, o.customer_name, o.product_name, o.renews_at, o.stars FROM partner_api.orders o WHERE o.status = 'active' AND o.billing = 'annual' AND o.renews_at < $1 ORDER BY o.renews_at`, [addDays(now, 90)]),
        retention: await tx.row(`SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled FROM partner_api.orders WHERE billing <> 'one_time'`),
        training: await tx.row(`SELECT (SELECT count(*)::int FROM partner_api.courses c LEFT JOIN partner_api.products p ON p.id = c.product_id WHERE c.product_id IS NULL OR p.partnership_status = 'approved') AS courses, (SELECT count(DISTINCT course_id)::int FROM partner_api.course_results WHERE mine AND passed AND (expires_at IS NULL OR expires_at > now())) AS passed`),
        ranking: await tx.rows(`SELECT * FROM partner_api.ranking WHERE place <= 10 OR mine ORDER BY place, name LIMIT 11`),
        next: this.nextSteps(open, now),
      }
    })
  }

  /** Expected value and commission of open deals by the month they should close. An estimate, clearly not a promise. */
  private forecast(open: Row[], now: Date) {
    const months = new Map<string, { month: string; currency: string; deals: number; value: bigint; commission: bigint }>()
    for (const d of open) {
      const value = (d.expected_value_minor ?? d.price_minor) as bigint | null
      if (!value) continue
      const close = d.expected_close ? new Date(d.expected_close) : addDays(now, 60)
      const m = month(close < now ? now : close), key = `${m} ${d.currency}`
      const row = months.get(key) ?? { month: m, currency: d.currency, deals: 0, value: 0n, commission: 0n }
      const full = d.components ? calculateCommission(readPolicy(d.components), { trigger: 'first_sale', baseMinor: value, history: {}, collectedBeforeMinor: 0n }).reduce((a, l) => a + l.amountMinor, 0n) : 0n
      row.deals++
      row.value += expectedValue(value, d.stage_type as StageType)
      row.commission += expectedValue(percentOf(full, d.my_share_bps ?? 0), d.stage_type as StageType)
      months.set(key, row)
    }
    return [...months.values()].sort((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency))
  }
  private nextSteps(open: Row[], now: Date) {
    return open.map((d) => ({ id: d.id, ref: d.ref, customer_name: d.customer_name, product_name: d.product_name, idle: Math.floor((now.getTime() - new Date(d.last_activity_at).getTime()) / 86_400_000), stage: d.stage_type }))
      .filter((d) => d.idle >= 7).sort((a, b) => b.idle - a.idle).slice(0, 8)
  }

  private async figures(tx: Tx, from: Date, to: Date, money: boolean): Promise<Figures> {
    const v = [from, to]
    const { won, leads } = (await tx.row<{ won: number; leads: number }>(FIGURES.counts, v))!
    return { sales: money ? await tx.rows(FIGURES.sales, v) : [], margin: money ? await tx.rows(FIGURES.margin, v) : [], won, leads }
  }

  /** The team's home page: this month against the same days of last month, the targets, and what deserves a look. */
  async deskHome(me: Actor) {
    const now = this.clock.now(), m = monthToDate(now), money = ['admin', 'finance'].includes(me.role)
    return this.db.system(async (tx) => {
      // Up to and including this moment, so that what has just happened is counted.
      const current = await this.figures(tx, m.from, new Date(now.getTime() + 1), money), before = await this.figures(tx, m.beforeFrom, m.beforeTo, money)
      const targets = await tx.rows(`SELECT metric, currency, target FROM core.company_targets WHERE month = $1 AND ($2 OR metric = 'won') ORDER BY metric, currency`, [m.from, money])
      const trend = money ? await tx.rows(`SELECT to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, currency, sum(base_minor - refunded_minor * base_minor / total_minor)::bigint AS amount FROM core.invoices WHERE paid_at >= $1 AND total_minor > 0 GROUP BY 1, 2 ORDER BY 1`, [addMonths(m.from, -23)]) : []
      const stalled = (await tx.row<{ n: number }>(`SELECT count(*)::int AS n FROM core.opportunities WHERE stage_type NOT IN ('won', 'lost') AND last_activity_at < $1`, [addDays(now, -STALLED_DAYS)]))!.n
      const atRisk = (await healthOf(tx, now)).filter((c) => c.health === 'at_risk').length
      return { month: month(now), money, current, before, targets, trend, insights: this.insightsFor(now, current, targets, trend, stalled, atRisk) }
    })
  }

  /** Rules on the platform's own figures. Each states the numbers it rests on, and none is a guess. */
  private insightsFor(now: Date, current: Figures, targets: Row[], trend: Row[], stalled: number, atRisk: number): Insight[] {
    const found: Insight[] = []
    const last = month(addMonths(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), -1))
    for (const [currency, rows] of Map.groupBy(trend, (r) => r.currency as string)) {
      // Every month from the first sale to last month, so that a quiet month counts as nothing sold.
      const values: number[] = []
      for (let at = new Date(`${rows[0]!.month}-01T00:00:00Z`); month(at) <= last; at = addMonths(at, 1)) values.push(Number(rows.find((r) => r.month === month(at))?.amount ?? 0))
      const latest = values.pop(), odd = latest === undefined ? null : unusual(values.slice(-12), latest)
      if (odd) found.push({ key: `unusual-${currency}`, title: `Customer payments in ${currency} were unusually ${odd.kind} last month`, detail: `${formatMoney(BigInt(latest!), currency)} against a monthly average of ${formatMoney(BigInt(odd.usual), currency)} over the ${Math.min(values.length, 12)} months before.`, href: '/desk/insights' })
    }
    for (const t of targets) {
      const count = t.metric === 'won', done = count ? current.won : BigInt((current[t.metric as 'sales' | 'margin'].find((r) => r.currency === t.currency)?.amount as bigint | undefined) ?? 0)
      const p = pace(done, t.target as bigint, now)
      const say = (v: bigint | number) => (count ? String(v) : formatMoney(BigInt(v), t.currency as string))
      const name = { sales: 'customer payments', margin: 'margin', won: 'won deals' }[t.metric as Metric]
      if (p?.behind) found.push({ key: `pace-${t.metric}-${t.currency}`, title: `This month's target for ${name}${t.currency ? ` in ${t.currency}` : ''} is likely to be missed`, detail: `${say(done)} of ${say(t.target as bigint)} so far. At this pace the month ends near ${say(p.projected)}.`, href: count ? '/desk/deals' : '/desk/sales' })
    }
    if (atRisk) found.push({ key: 'risk', title: `${atRisk} ${atRisk === 1 ? 'customer is' : 'customers are'} at risk`, detail: 'Overdue invoices, a low rating, a cancellation or open requests. Each customer lists its reasons.', href: '/desk/customers?show=care' })
    if (stalled) found.push({ key: 'stalled', title: `${stalled} open ${stalled === 1 ? 'deal has' : 'deals have'} had no activity for ${STALLED_DAYS} days`, detail: 'A call or a note keeps a deal moving.', href: '/desk/deals' })
    return found
  }
  /** A target of nothing removes it. */
  async setCompanyTarget(me: Actor, metric: Metric, currency: string, target: bigint): Promise<void> {
    const at = `${month(this.clock.now())}-01`
    await this.db.system(async (tx) => {
      if (target <= 0n) await tx.rows(`DELETE FROM core.company_targets WHERE month = $1 AND metric = $2 AND currency = $3`, [at, metric, currency])
      else await tx.rows(`INSERT INTO core.company_targets (month, metric, currency, target, set_by) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (month, metric, currency) DO UPDATE SET target = $4, set_by = $5`, [at, metric, currency, target, me.userId])
      await recordEvent(tx, me, { type: 'target.set', subject: ['organization', me.orgId], summary: target <= 0n ? `Removed the ${metric} target${currency && ` in ${currency}`}` : `Set the ${metric} target for ${at.slice(0, 7)}`, details: { metric, currency, target: String(target) } })
    })
  }

  async desk(range: Range = {}) {
    const [from, to] = this.span(range), now = this.clock.now()
    // Counts cover the chosen dates, or everything when none are chosen. The comparison needs a length, so it takes 30 days.
    const all = [range.from ? from : new Date(0), to]
    const until = to < now ? to : new Date(now.getTime() + 1), since = range.from ? from : addDays(until, -30)
    const [beforeFrom, beforeTo] = periodBefore(since, until)
    const made = 'WHERE submitted_at BETWEEN $1 AND $2'
    return this.db.system(async (tx) => ({
      period: { from: since.toISOString().slice(0, 10), to: until.toISOString().slice(0, 10), chosen: !!(range.from || range.to), now: await this.figures(tx, since, until, true), before: await this.figures(tx, beforeFrom, beforeTo, true) },
      counts: await tx.row(`SELECT (SELECT count(*)::int FROM core.organizations WHERE kind = 'supplier' AND status = 'active') AS suppliers, (SELECT count(*)::int FROM core.products WHERE status = 'published') AS products, (SELECT count(*)::int FROM core.organizations WHERE kind = 'partner' AND status = 'active' AND id <> core.house()) AS partners,
        (SELECT count(DISTINCT partner_org_id)::int FROM core.leads WHERE submitted_at > $1 AND partner_org_id <> core.house()) AS active_partners, (SELECT count(*)::int FROM core.opportunities WHERE stage_type NOT IN ('open', 'won', 'lost')) AS qualified, (SELECT count(*)::int FROM core.tickets WHERE status <> 'resolved') AS tickets`, [addDays(now, -90)]),
      funnel: await tx.row(`SELECT (SELECT count(*)::int FROM core.leads ${made}) AS leads, (SELECT count(*)::int FROM core.leads ${made} AND status = 'accepted') AS accepted, (SELECT count(DISTINCT m.opportunity_id)::int FROM core.demos m JOIN core.opportunities d ON d.id = m.opportunity_id JOIN core.leads l ON l.id = d.lead_id ${made} AND m.status = 'completed' AND m.kind = 'demo') AS demos,
        (SELECT count(DISTINCT q.opportunity_id)::int FROM core.quotes q JOIN core.opportunities d ON d.id = q.opportunity_id JOIN core.leads l ON l.id = d.lead_id ${made} AND q.${SENT}) AS quotes,
        (SELECT count(*)::int FROM core.opportunities d JOIN core.leads l ON l.id = d.lead_id ${made} AND d.stage_type = 'won') AS won, (SELECT count(*)::int FROM core.opportunities d JOIN core.leads l ON l.id = d.lead_id ${made} AND d.stage_type = 'lost') AS lost`, all),
      sales: await tx.rows(`SELECT to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, currency, sum(base_minor - refunded_minor * base_minor / total_minor)::bigint AS amount FROM core.invoices WHERE paid_at BETWEEN $1 AND $2 AND total_minor > 0 GROUP BY 1, 2 ORDER BY 1`, [from, to]),
      margin: await tx.rows(`SELECT to_char(t.posted_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, t.currency, (-sum(l.amount_minor))::bigint AS amount FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id WHERE l.account = 'platform_margin' AND t.posted_at BETWEEN $1 AND $2 GROUP BY 1, 2 ORDER BY 1`, [from, to]),
      liabilities: await tx.rows(`SELECT currency, coalesce(sum(amount_minor) FILTER (WHERE kind <> 'supplier'), 0)::bigint AS partners, coalesce(sum(amount_minor) FILTER (WHERE kind = 'supplier'), 0)::bigint AS suppliers FROM core.payables WHERE status IN ('pending', 'approved', 'payable', 'processing', 'on_hold', 'disputed') GROUP BY 1 ORDER BY 1`),
      recurring: await tx.rows(`SELECT currency, sum(monthly)::bigint AS amount, count(*)::int AS orders FROM (SELECT DISTINCT ON (o.id) i.currency, CASE o.billing WHEN 'annual' THEN i.base_minor / 12 ELSE i.base_minor END AS monthly FROM core.orders o JOIN core.invoices i ON i.order_id = o.id WHERE o.status = 'active' AND o.billing <> 'one_time' ORDER BY o.id, i.period_no DESC) x GROUP BY 1 ORDER BY 1`),
      payouts: await tx.rows(`SELECT currency, sum(amount_minor)::bigint AS amount FROM core.payouts WHERE status = 'paid' GROUP BY 1 ORDER BY 1`),
      products: await tx.rows(`SELECT p.name, count(d.id)::int AS deals, count(d.id) FILTER (WHERE d.stage_type = 'won')::int AS won, (SELECT count(*)::int FROM core.enquiries e WHERE e.product_id = p.id) AS enquiries FROM core.products p LEFT JOIN core.opportunities d ON d.product_id = p.id GROUP BY p.id ORDER BY won DESC, deals DESC, p.name LIMIT 10`),
      // Which kind of partner sells what, to whom, and where.
      patterns: await tx.rows(`SELECT c.name AS category, coalesce(o.partner_type, 'not given') AS partner_type, coalesce(l.industry, 'Not given') AS industry, l.country, count(*)::int AS deals, count(*) FILTER (WHERE d.stage_type = 'won')::int AS won FROM core.opportunities d JOIN core.leads l ON l.id = d.lead_id JOIN core.products p ON p.id = d.product_id JOIN core.categories c ON c.id = p.category_id JOIN core.organizations o ON o.id = d.partner_org_id GROUP BY 1, 2, 3, 4 ORDER BY won DESC, deals DESC LIMIT 12`),
      demand: await tx.rows(`SELECT country, count(*)::int AS requests, count(*) FILTER (WHERE enquiry)::int AS enquiries FROM (SELECT country, false AS enquiry FROM core.leads WHERE enquiry_id IS NULL AND submitted_at BETWEEN $1 AND $2 UNION ALL SELECT country, true FROM core.enquiries WHERE created_at BETWEEN $1 AND $2) x GROUP BY 1 ORDER BY 2 DESC LIMIT 12`, all),
      suppliers: await tx.rows(`SELECT o.id, o.name, count(l.id)::int AS leads, (SELECT count(*)::int FROM core.opportunities d WHERE d.supplier_org_id = o.id AND d.stage_type = 'won') AS won, (SELECT round(avg(r.stars), 1)::float FROM core.ratings r JOIN core.orders x ON x.id = r.order_id JOIN core.supplier_offers f ON f.id = x.offer_id WHERE f.supplier_org_id = o.id) AS stars,
        (SELECT count(*)::int FROM core.orders x JOIN core.supplier_offers f ON f.id = x.offer_id WHERE f.supplier_org_id = o.id AND x.delivered_at IS NULL AND x.status = 'active' AND x.created_at < $1) AS late FROM core.organizations o LEFT JOIN core.current_sources s ON s.supplier_org_id = o.id LEFT JOIN core.leads l ON l.product_id = s.product_id WHERE o.kind = 'supplier' AND o.status = 'active' GROUP BY o.id ORDER BY won DESC, leads DESC LIMIT 20`, [addDays(now, -14)]),
      partners: await tx.rows(`SELECT o.id, o.name, o.country, st.*, (SELECT max(d.last_activity_at) FROM core.opportunities d WHERE d.partner_org_id = o.id) AS last_active FROM core.partner_stats st JOIN core.organizations o ON o.id = st.partner_org_id WHERE o.status = 'active' ORDER BY st.won DESC, st.leads DESC LIMIT 20`),
      best: await tx.rows(`SELECT c.name, i.currency, sum(i.base_minor - i.refunded_minor * i.base_minor / i.total_minor)::bigint AS paid, min(i.paid_at) AS since, count(DISTINCT o.product_id)::int AS products, min(o.opportunity_id::text) AS deal_id
        FROM core.invoices i JOIN core.orders o ON o.id = i.order_id JOIN core.customers c ON c.id = o.customer_id WHERE i.paid_at IS NOT NULL AND i.total_minor > 0 GROUP BY c.id, i.currency ORDER BY i.currency, paid DESC LIMIT 20`),
      retention: await tx.row(`SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*)::int AS total FROM core.orders WHERE billing <> 'one_time'`),
      // Sold or registered before, but silent for two months.
      quiet: await tx.rows(`SELECT o.id, o.name, max(greatest(l.submitted_at, d.last_activity_at)) AS last_active, count(DISTINCT l.id)::int AS leads FROM core.organizations o JOIN core.leads l ON l.partner_org_id = o.id LEFT JOIN core.opportunities d ON d.partner_org_id = o.id WHERE o.status = 'active' AND o.id <> core.house() GROUP BY o.id HAVING max(greatest(l.submitted_at, d.last_activity_at)) < $1 ORDER BY 3 LIMIT 20`, [addDays(now, -60)]),
      customers: (await healthOf(tx, now)).filter((c) => c.health !== 'good').sort((a, b) => a.health.localeCompare(b.health)).slice(0, 20),
      lost: await tx.rows(`SELECT e.details->'evidence'->>'reason' AS reason, count(*)::int AS deals FROM core.domain_events e WHERE e.type = 'deal.stage_changed' AND e.details->>'toType' = 'lost' AND e.at BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, all),
      cycleDays: (await tx.row(`SELECT round(avg(extract(epoch FROM d.closed_at - l.submitted_at) / 86400))::int AS days FROM core.opportunities d JOIN core.leads l ON l.id = d.lead_id WHERE d.stage_type = 'won'`))?.days ?? null,
      risks: await tx.rows(`SELECT l.id, l.ref, l.company_name, l.risks, l.status, o.id AS partner_org_id, o.name AS partner_name FROM core.leads l JOIN core.organizations o ON o.id = l.partner_org_id WHERE cardinality(l.risks) > 0 ORDER BY l.submitted_at DESC LIMIT 20`),
      assistant: await tx.row(`SELECT count(*)::int AS uses, coalesce(sum(tokens), 0)::int AS tokens FROM core.assistant_uses WHERE at > $1`, [addDays(now, -30)]),
    }))
  }

  /** One month for one organization: what was owed at the start, what changed, and what is owed at the end. */
  async statement(me: Actor, m: string) {
    const [y, n] = m.split('-').map(Number) as [number, number]
    const from = new Date(Date.UTC(y, n - 1, 1)), to = addMonths(from, 1)
    if (from > this.clock.now()) throw new RuleError('This month has not started yet')
    const api = 'partner_api'
    return this.read(me, async (tx) => ({
      month: m, account: await tx.row(`SELECT ref, name, country FROM ${api}.account`),
      totals: await tx.rows(`SELECT currency, sum(amount) FILTER (WHERE at < $1)::bigint AS opening, coalesce(sum(amount) FILTER (WHERE at >= $1 AND NOT payout AND amount > 0), 0)::bigint AS earned, coalesce(sum(amount) FILTER (WHERE at >= $1 AND NOT payout AND amount < 0), 0)::bigint AS returned, coalesce(-sum(amount) FILTER (WHERE at >= $1 AND payout), 0)::bigint AS paid, sum(amount)::bigint AS closing
        FROM (SELECT currency, amount_minor AS amount, created_at AS at, false AS payout FROM ${api}.earnings UNION ALL SELECT currency, -amount_minor, paid_at, true FROM ${api}.payouts WHERE status = 'paid') x WHERE at < $2 GROUP BY currency ORDER BY currency`, [from, to]),
      items: await tx.rows(`SELECT created_at, currency, amount_minor, kind, explanation, invoice_ref, customer_name, product_name, payout_ref FROM ${api}.earnings WHERE created_at >= $1 AND created_at < $2 ORDER BY created_at, id`, [from, to]),
      payouts: await tx.rows(`SELECT ref, currency, amount_minor, tax_minor, bank_reference, paid_at FROM ${api}.payouts WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2 ORDER BY paid_at`, [from, to]),
    }))
  }

  /** Lists as spreadsheets. Each query reads the caller's own views. */
  async export(me: Actor, what: string, range: Range): Promise<Row[]> {
    const sql = EXPORTS[me.kind][what]
    if (!sql) throw new RuleError('This list cannot be exported')
    const rows = me.kind === 'platform' ? await this.db.system((tx) => tx.rows(sql)) : await this.read(me, (tx) => tx.rows(sql))
    // A list with a date on each row follows the chosen range.
    return rows.filter((r) => { const at = (r.date ?? r.created ?? r.added) as Date | undefined; return !at || ((!range.from || at >= new Date(`${range.from}T00:00:00Z`)) && (!range.to || at <= new Date(`${range.to}T23:59:59.999Z`))) })
  }

  /** The dates a report covers. Without any, the last twelve months. */
  private span(range: Range): [Date, Date] {
    if (range.from && range.to && range.from > range.to) throw new RuleError('The first date is after the last date')
    return [range.from ? new Date(`${range.from}T00:00:00Z`) : this.since(), range.to ? new Date(`${range.to}T23:59:59.999Z`) : new Date('9999-12-31T00:00:00Z')]
  }

  /** Trends, the path from clicks to wins, channels, links, and the comparison of people and units, all for one range of dates. */
  async performance(me: Actor, range: Range & { by?: 'day' | 'week' | 'month' | 'year' }) {
    const [from, to] = this.span(range), by = range.by ?? 'month', v = [from, to]
    const within = `FROM partner_api.performance WHERE submitted_at BETWEEN $1 AND $2`
    const counts = `count(*)::int AS referrals, count(*) FILTER (WHERE accepted)::int AS accepted, count(*) FILTER (WHERE won)::int AS won`
    return this.read(me, async (tx) => ({
      from: from.toISOString().slice(0, 10), to: range.to ?? null, by,
      trend: await tx.rows(`SELECT date_trunc($3, submitted_at, 'UTC') AS period, ${counts} ${within} GROUP BY 1 ORDER BY 1`, [...v, by]),
      funnel: await tx.row(`SELECT (SELECT coalesce(sum(visits), 0)::int FROM partner_api.link_days WHERE day BETWEEN ($1::timestamptz AT TIME ZONE 'UTC')::date AND ($2::timestamptz AT TIME ZONE 'UTC')::date) AS clicks, ${counts} ${within}`, v),
      channels: await tx.rows(`WITH clicks AS (SELECT coalesce(channel, 'No channel given') AS channel, sum(visits)::int AS clicks FROM partner_api.link_days WHERE day BETWEEN ($1::timestamptz AT TIME ZONE 'UTC')::date AND ($2::timestamptz AT TIME ZONE 'UTC')::date GROUP BY 1),
          made AS (SELECT CASE WHEN link_id IS NULL THEN 'Registered without a link' ELSE coalesce(channel, 'No channel given') END AS channel, ${counts} ${within} GROUP BY 1)
        SELECT channel, coalesce(clicks, 0) AS clicks, coalesce(referrals, 0) AS referrals, coalesce(accepted, 0) AS accepted, coalesce(won, 0) AS won FROM clicks FULL JOIN made USING (channel) ORDER BY won DESC, referrals DESC, clicks DESC`, v),
      links: await tx.rows(`SELECT link AS name, 'Link' AS kind, ${counts} ${within} AND link_id IS NOT NULL GROUP BY link_id, link
        UNION ALL SELECT campaign, 'Campaign', ${counts} ${within} AND campaign IS NOT NULL GROUP BY campaign ORDER BY won DESC, referrals DESC LIMIT 10`, v),
      members: await tx.rows(`SELECT member AS name, user_id, currency, ${counts}, sum(commission)::bigint AS commission ${within} GROUP BY user_id, member, currency ORDER BY referrals DESC, member`, v),
      totals: await tx.rows(`SELECT currency, ${counts}, sum(commission)::bigint AS commission ${within} GROUP BY currency ORDER BY currency NULLS LAST`, v),
      teams: await tx.rows(`SELECT coalesce(team, 'Not in a unit') AS name, currency, ${counts}, sum(commission)::bigint AS commission ${within} GROUP BY team_id, team, currency ORDER BY referrals DESC, name`, v),
    }))
  }

  /** What was earned against what was withdrawn, passed to members and paid to them, with the reason for each gap. */
  async reconciliation(me: Actor, range: Range) {
    const [from, to] = this.span(range), v = [from, to]
    return this.read(me, async (tx) => ({
      from: from.toISOString().slice(0, 10), to: range.to ?? null,
      platform: await tx.rows(`SELECT currency, sum(amount_minor)::bigint AS earned,
          coalesce(sum(amount_minor) FILTER (WHERE status IN ('pending', 'approved')), 0)::bigint AS waiting, coalesce(sum(amount_minor) FILTER (WHERE status IN ('on_hold', 'disputed')), 0)::bigint AS held,
          coalesce(sum(amount_minor) FILTER (WHERE status = 'payable'), 0)::bigint AS available, coalesce(sum(amount_minor) FILTER (WHERE status = 'processing'), 0)::bigint AS withdrawing,
          coalesce(sum(amount_minor) FILTER (WHERE status IN ('paid', 'clawed_back')), 0)::bigint AS withdrawn
        FROM partner_api.earnings WHERE status <> 'reversed' AND created_at BETWEEN $1 AND $2 GROUP BY currency ORDER BY currency`, v),
      members: await tx.rows(`WITH s AS (SELECT currency, sum(amount_minor) AS allocated, coalesce(sum(amount_minor) FILTER (WHERE status IN ('payable', 'processing', 'paid', 'clawed_back')), 0) AS released FROM partner_api.member_shares WHERE created_at BETWEEN $1 AND $2 GROUP BY 1),
          p AS (SELECT currency, sum(amount_minor) AS paid FROM partner_api.member_payments WHERE paid_on BETWEEN $1::date AND $2::date GROUP BY 1)
        SELECT currency, coalesce(allocated, 0)::bigint AS allocated, (coalesce(allocated, 0) - coalesce(released, 0))::bigint AS not_yet_released, coalesce(released, 0)::bigint AS released, coalesce(paid, 0)::bigint AS paid, (coalesce(released, 0) - coalesce(paid, 0))::bigint AS owed
        FROM s FULL JOIN p USING (currency) ORDER BY currency`, v),
      payouts: await tx.rows(`SELECT currency, sum(amount_minor)::bigint AS sent, sum(tax_minor)::bigint AS tax FROM partner_api.payouts WHERE status = 'paid' AND paid_at BETWEEN $1 AND $2 GROUP BY currency ORDER BY currency`, v),
    }))
  }

  /** A person's own number of referrals to aim for each month. Past months stay. */
  async target(me: Actor): Promise<{ current: number | null; months: Row[] }> {
    const now = this.clock.now()
    const rows = await this.db.system((tx) => tx.rows(`SELECT t.month, t.target, (SELECT count(*)::int FROM core.leads l WHERE l.partner_org_id = t.org_id AND l.created_by = t.user_id AND date_trunc('month', l.submitted_at, 'UTC') = t.month::timestamp AT TIME ZONE 'UTC') AS done
      FROM core.personal_targets t WHERE t.org_id = $1 AND t.user_id = $2 ORDER BY t.month DESC LIMIT 7`, [me.orgId, me.userId]))
    const current = rows.find((r) => month(new Date(r.month)) === month(now))
    return { current: (current?.target as number) ?? null, months: rows }
  }
  async setTarget(me: Actor, count: number): Promise<void> {
    await this.db.system((tx) => tx.rows(`INSERT INTO core.personal_targets (org_id, user_id, month, target) VALUES ($1, $2, $3, $4) ON CONFLICT (org_id, user_id, month) DO UPDATE SET target = $4`, [me.orgId, me.userId, `${month(this.clock.now())}-01`, count]))
  }
}

const EARNINGS = `SELECT created_at AS date, customer_name AS customer, product_name AS product, invoice_ref AS invoice, currency, amount_minor AS amount, status, payout_ref AS payout`
const PAYOUTS = `SELECT ref, created_at AS created, paid_at AS paid, currency, amount_minor AS amount, tax_minor AS tax_withheld, status, bank_reference`
const EXPORTS: Record<Actor['kind'], Record<string, string>> = {
  partner: {
    referrals: `SELECT ref, submitted_at AS date, product, company_name AS company, member, team AS unit, channel, link, campaign, accepted, won, currency, commission FROM partner_api.performance ORDER BY submitted_at`,
    allocations: `SELECT created_at AS date, member, company_name AS company, currency, amount_minor AS amount, status FROM partner_api.member_shares ORDER BY created_at`,
    'member-payments': `SELECT paid_on AS date, member, reference, currency, amount_minor AS amount FROM partner_api.member_payments ORDER BY paid_on`,
    earnings: `${EARNINGS}, explanation FROM partner_api.earnings ORDER BY created_at`, payouts: `${PAYOUTS} FROM partner_api.payouts ORDER BY created_at`,
    leads: `SELECT ref, submitted_at AS date, product_name AS product, company_name AS company, country, contact_name AS contact, contact_email AS email, status, score FROM partner_api.leads ORDER BY submitted_at`,
    deals: `SELECT ref, created_at AS date, product_name AS product, customer_name AS customer, country, stage_key AS stage, currency, expected_value_minor AS expected_value FROM partner_api.deals ORDER BY created_at`,
    customers: `SELECT name, country, website, industry, size, city, status, product_name AS product, owner, created_at AS added FROM partner_api.prospects ORDER BY name`,
  },
  platform: {
    invoices: `SELECT i.ref, i.created_at AS date, c.name AS customer, p.name AS product, i.currency, i.base_minor AS amount, i.tax_minor AS tax, i.total_minor AS total, i.refunded_minor AS refunded, i.status, i.paid_at AS paid FROM core.invoices i JOIN core.orders o ON o.id = i.order_id JOIN core.customers c ON c.id = o.customer_id JOIN core.products p ON p.id = o.product_id ORDER BY i.created_at`,
    payables: `SELECT y.created_at AS date, o.name AS organization, y.kind, i.ref AS invoice, y.currency, y.amount_minor AS amount, y.status, y.explanation FROM core.payables y JOIN core.organizations o ON o.id = y.org_id LEFT JOIN core.invoices i ON i.id = y.invoice_id ORDER BY y.created_at`,
    payouts: `SELECT p.ref, p.created_at AS created, p.paid_at AS paid, o.name AS organization, p.currency, p.amount_minor AS amount, p.tax_minor AS tax_withheld, p.status, p.bank_reference FROM core.payouts p JOIN core.organizations o ON o.id = p.org_id ORDER BY p.created_at`,
    ledger: `SELECT t.posted_at AS date, e.code AS entity, t.kind, l.account, o.name AS organization, t.currency, l.amount_minor AS amount FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id JOIN core.legal_entities e ON e.id = t.entity_id LEFT JOIN core.organizations o ON o.id = l.org_id ORDER BY t.posted_at, t.id`,
    journal: `SELECT t.posted_at AS date, t.id AS entry, e.code AS entity, t.kind, l.account, o.name AS organization, t.currency, greatest(l.amount_minor, 0) AS debit, greatest(-l.amount_minor, 0) AS credit FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id JOIN core.legal_entities e ON e.id = t.entity_id LEFT JOIN core.organizations o ON o.id = l.org_id ORDER BY t.posted_at, t.id, l.id`,
    leads: `SELECT l.ref, l.submitted_at AS date, p.name AS product, l.company_name AS company, l.country, l.industry, o.name AS partner, l.status, l.score, array_to_string(l.risks, '; ') AS risks FROM core.leads l JOIN core.products p ON p.id = l.product_id JOIN core.organizations o ON o.id = l.partner_org_id ORDER BY l.submitted_at`,
  },
}

export const decimal = (v: bigint, currency = 'USD'): string => {
  const exp = exponentOf(currency), digits = (v < 0n ? -v : v).toString().padStart(exp + 1, '0')
  return `${v < 0n ? '-' : ''}${digits.slice(0, digits.length - exp)}${exp ? `.${digits.slice(-exp)}` : ''}`
}
/** Amounts leave as plain decimals. Text that a spreadsheet would run as a formula is made harmless. */
/** The same rows as cells for a workbook, with amounts as numbers. */
export function toCells(rows: Row[]): Array<Array<string | number>> {
  if (!rows.length) return [['Nothing to show yet']]
  const keys = Object.keys(rows[0]!)
  return [keys.map((k) => k.replace(/_/g, ' ')), ...rows.map((r) => keys.map((k) => {
    const v = r[k]
    return v === null || v === undefined ? '' : typeof v === 'bigint' ? Number(decimal(v, r.currency)) : typeof v === 'number' ? v : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)
  }))]
}
export function toCsv(rows: Row[]): string {
  if (!rows.length) return 'Nothing to show yet\r\n'
  const keys = Object.keys(rows[0]!)
  const cell = (v: unknown, currency?: string): string => {
    if (v === null || v === undefined) return ''
    if (typeof v === 'bigint') return decimal(v, currency)
    if (v instanceof Date) return v.toISOString().slice(0, 10)
    if (typeof v === 'number') return String(v)
    const s = String(v)
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`
  }
  return [keys.map((k) => k.replace(/_/g, ' ')).join(','), ...rows.map((r) => keys.map((k) => cell(r[k], r.currency)).join(','))].join('\r\n') + '\r\n'
}
