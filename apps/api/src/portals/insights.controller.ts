import { Controller, Get, HttpCode, Inject, Param, Post, Put, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { AssistantService, PURPOSES } from '../assistant/assistant.service.ts'
import { InsightsService, toCells, toCsv } from '../insights/insights.service.ts'
import { toPdf } from '../insights/pdf.ts'
import { toXlsx } from '../insights/xlsx.ts'
import { type Actor, RuleError } from '../shared/core.ts'
import { Audience, Can, Input, Me, optionalText, Query, uuid } from '../shared/http.ts'

const Ask = z.object({ purpose: z.enum(PURPOSES), productId: uuid.optional(), dealId: uuid.optional(), question: optionalText(2000), language: optionalText(40) })
const MONEY = ['earnings', 'payouts', 'invoices', 'payables', 'ledger', 'journal', 'allocations', 'member-payments']
const day = z.iso.date().optional()
const Range = z.object({ from: day, to: day })

/** Dashboards, statements and exports. */
@Audience('partner', 'platform') @Controller('insights')
export class InsightsController {
  constructor(@Inject(InsightsService) private insights: InsightsService) {}
  @Get() @Can('insights') overview(@Me() me: Actor, @Query(Range) q: z.infer<typeof Range>): Promise<unknown> { return me.kind === 'platform' ? this.insights.desk(q) : this.insights.partner(me, q) }
  @Get('statements/:month') @Can('money') statement(@Me() me: Actor, @Param('month') month: string) {
    if (me.kind === 'platform') throw new RuleError('Statements belong to partners')
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new RuleError('Choose a month')
    return this.insights.statement(me, month)
  }
  @Get('performance') @Can('insights') performance(@Me() me: Actor, @Query(Range.extend({ by: z.enum(['day', 'week', 'month', 'year']).optional() })) q: { from?: string; to?: string; by?: 'day' | 'week' | 'month' | 'year' }) {
    if (me.kind !== 'partner') throw new RuleError('These reports belong to partners')
    return this.insights.performance(me, q)
  }
  @Get('reconciliation') @Can('money') reconciliation(@Me() me: Actor, @Query(Range) q: z.infer<typeof Range>) {
    if (me.kind !== 'partner') throw new RuleError('These reports belong to partners')
    return this.insights.reconciliation(me, q)
  }
  @Get('target') target(@Me() me: Actor) { return this.insights.target(me) }
  @Put('target') @Can('leads') @HttpCode(204) setTarget(@Me() me: Actor, @Input(z.object({ count: z.coerce.number().int().min(1).max(10_000) })) b: { count: number }) { return this.insights.setTarget(me, b.count) }
  @Get('export/:list') async export(@Me() me: Actor, @Param('list') list: string, @Query(Range.extend({ format: z.enum(['csv', 'xlsx', 'pdf']).default('csv') })) q: { from?: string; to?: string; format: 'csv' | 'xlsx' | 'pdf' }, @Res() res: Response) {
    if (MONEY.includes(list) && !(me.kind === 'platform' ? ['admin', 'finance'].includes(me.role) : (me.can ?? []).includes('money'))) throw new RuleError('Your role does not allow this export')
    const rows = await this.insights.export(me, list, q)
    const file = (type: string) => ({ 'content-type': type, 'content-disposition': `attachment; filename="${list}.${q.format}"`, 'cache-control': 'private, no-store' })
    if (q.format === 'pdf') { res.set(file('application/pdf')).send(await toPdf(toCells(rows), `${list.replace(/[-_]/g, ' ')}${q.from || q.to ? `, ${q.from ?? 'start'} to ${q.to ?? 'today'}` : ''}`)); return }
    if (q.format === 'xlsx') { res.set(file('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).send(toXlsx(toCells(rows))); return }
    // The mark at the start lets spreadsheet programs read letters such as Bangla correctly.
    res.set(file('text/csv; charset=utf-8')).send(`\uFEFF${toCsv(rows)}`)
  }
}

@Audience('partner') @Controller('partner/assistant')
export class AssistantController {
  constructor(@Inject(AssistantService) private assistant: AssistantService) {}
  @Get() status() { return { enabled: this.assistant.enabled } }
  @Post() @HttpCode(200) ask(@Me() me: Actor, @Input(Ask) b: z.infer<typeof Ask>) { return this.assistant.ask(me, b) }
}
