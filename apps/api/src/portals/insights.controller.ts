import { roleCan } from '@app/domain'
import { Controller, Get, HttpCode, Inject, Param, Post, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { AssistantService, PURPOSES } from '../assistant/assistant.service.ts'
import { InsightsService } from '../insights/insights.service.ts'
import { type Actor, RuleError } from '../shared/core.ts'
import { Audience, Can, Input, Me, optionalText, uuid } from '../shared/http.ts'

const Ask = z.object({ purpose: z.enum(PURPOSES), productId: uuid.optional(), dealId: uuid.optional(), question: optionalText(2000), language: optionalText(40) })
const MONEY = ['earnings', 'payouts', 'invoices', 'payables', 'ledger']

/** Dashboards, statements and exports. */
@Audience('partner', 'supplier', 'platform') @Controller('insights')
export class InsightsController {
  constructor(@Inject(InsightsService) private insights: InsightsService) {}
  @Get() @Can('insights') overview(@Me() me: Actor): Promise<unknown> { return me.kind === 'platform' ? this.insights.desk() : this.insights[me.kind](me) }
  @Get('statements/:month') @Can('money') statement(@Me() me: Actor, @Param('month') month: string) {
    if (me.kind === 'platform') throw new RuleError('Statements belong to partners and companies')
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new RuleError('Choose a month')
    return this.insights.statement(me, month)
  }
  @Get('export/:list') async export(@Me() me: Actor, @Param('list') list: string, @Res() res: Response) {
    if (MONEY.includes(list) && !(me.kind === 'platform' ? ['admin', 'finance'].includes(me.role) : roleCan(me.kind, me.role, 'money'))) throw new RuleError('Your role does not allow this export')
    const csv = await this.insights.export(me, list)
    // The mark at the start lets spreadsheet programs read letters such as Bangla correctly.
    res.set({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${list}.csv"`, 'cache-control': 'private, no-store' }).send(`\uFEFF${csv}`)
  }
}

@Audience('partner') @Controller('partner/assistant')
export class AssistantController {
  constructor(@Inject(AssistantService) private assistant: AssistantService) {}
  @Get() status() { return { enabled: this.assistant.enabled } }
  @Post() @HttpCode(200) ask(@Me() me: Actor, @Input(Ask) b: z.infer<typeof Ask>) { return this.assistant.ask(me, b) }
}
