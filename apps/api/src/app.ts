import 'reflect-metadata'
import { type INestApplication, Module, type OnApplicationBootstrap, type OnApplicationShutdown, Inject, Logger } from '@nestjs/common'
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { OrdersService } from './billing/orders.service.ts'
import { PaymentsService } from './billing/payments.service.ts'
import { PayoutsService } from './billing/payouts.service.ts'
import { TestProvider } from './billing/providers.ts'
import { CatalogueService } from './catalogue/catalogue.service.ts'
import { IdentityController } from './identity/identity.controller.ts'
import { IdentityService } from './identity/identity.service.ts'
import { LeadsService } from './leads/leads.service.ts'
import { PipelineService } from './pipeline/pipeline.service.ts'
import { CustomerController } from './portals/customer.controller.ts'
import { DeskController } from './portals/desk.controller.ts'
import { PartnerController } from './portals/partner.controller.ts'
import { SupplierController } from './portals/supplier.controller.ts'
import { Clock, Db } from './shared/core.ts'
import { AuthGuard, ErrorFilter } from './shared/http.ts'

@Module({
  controllers: [IdentityController, CustomerController, PartnerController, SupplierController, DeskController],
  providers: [
    { provide: Db, useFactory: () => new Db() }, Clock, TestProvider, IdentityService, CatalogueService, LeadsService, PipelineService, OrdersService, PaymentsService, PayoutsService,
    { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout
  constructor(@Inject(PayoutsService) private payouts: PayoutsService) {}
  onApplicationBootstrap(): void {
    if (process.env.SWEEP === 'off') return
    const log = new Logger('Sweep')
    this.timer = setInterval(() => { this.payouts.sweep().catch((e) => log.error(e)) }, 60_000)
  }
  onApplicationShutdown(): void { clearInterval(this.timer) }
}

export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger: ['error', 'warn'] })
  // Amounts are bigint and travel as strings, so no client can round them.
  app.set('json replacer', (_key: string, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))
  app.disable('x-powered-by')
  app.enableShutdownHooks()
  return app
}
