import { Controller, Get, Inject, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { GROUPS, SalesService } from '../insights/sales.service.ts'
import { Audience, day, Query, Roles, uuid } from '../shared/http.ts'

// A filter left open arrives as an empty text.
const open = <T extends z.ZodType>(s: T) => z.union([z.literal('').transform(() => undefined), s]).optional()
const Filter = z.object({ from: open(day), to: open(day), partner: open(uuid), customer: open(uuid), product: open(uuid), supplier: open(uuid), by: open(z.enum(GROUPS)) })

/** Sales, cost and profit. */
@Audience('platform') @Controller('desk/sales')
export class SalesController {
  constructor(@Inject(SalesService) private sales: SalesService) {}
  @Get() report(@Query(Filter) f: z.infer<typeof Filter>) { return this.sales.report(f) }
  @Get('export') @Roles('finance') async csv(@Query(Filter) f: z.infer<typeof Filter>, @Res() res: Response) {
    res.set({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="sales.csv"', 'cache-control': 'private, no-store' }).send(`\uFEFF${await this.sales.csv(f)}`)
  }
}
