import { EarningsController, LevelsController, PushController, SandboxController } from './portals/extras.controller.ts'
import { ReportEmailsController, ReportStopController } from './portals/reports.controller.ts'
import { FinanceController, TaxController } from './portals/finance.controller.ts'
import { HelpController, HelpDeskController, PublicHelpController } from './portals/help.controller.ts'
import { CommunityController, PublicFaqController } from './portals/community.controller.ts'
import { OfficeController } from './portals/office.controller.ts'
import { CalendarService } from './booking/calendar.service.ts'
import { SigningService } from './files/signing.service.ts'
import { ConnectionsController } from './connections/connections.controller.ts'
import { ConnectionsService } from './connections/connections.service.ts'
import { DiscoveryModule } from '@nestjs/core'
import { ClosedController } from './portals/closed.controller.ts'
import 'reflect-metadata'
import { type INestApplication, Module, type OnApplicationBootstrap, type OnApplicationShutdown, Inject, Logger } from '@nestjs/common'
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AdminService } from './admin/admin.service.ts'
import { AccountController } from './account/account.controller.ts'
import { AccountService } from './account/account.service.ts'
import { SharesService } from './account/shares.service.ts'
import { AccountsService } from './customers/accounts.service.ts'
import { OrdersService } from './billing/orders.service.ts'
import { ApprovalsService } from './billing/approvals.service.ts'
import { PaymentsService } from './billing/payments.service.ts'
import { PayoutsService } from './billing/payouts.service.ts'
import { QuotesService } from './billing/quotes.service.ts'
import { CheckoutService } from './billing/checkout.service.ts'
import { TestProvider } from './billing/providers.ts'
import { CatalogueService } from './catalogue/catalogue.service.ts'
import { AssistantService } from './assistant/assistant.service.ts'
import { EnablementService } from './catalogue/enablement.service.ts'
import { QualificationService } from './catalogue/qualification.service.ts'
import { ListingService } from './catalogue/listing.service.ts'
import { InsightsService } from './insights/insights.service.ts'
import { CrmService } from './crm/crm.service.ts'
import { PortalService } from './customers/portal.service.ts'
import { OrganizationService } from './account/organization.service.ts'
import { GrowthService } from './account/growth.service.ts'
import { FraudService } from './support/fraud.service.ts'
import { FilesService } from './files/files.service.ts'
import { IdentityController } from './identity/identity.controller.ts'
import { IdentityService } from './identity/identity.service.ts'
import { LeadsService } from './leads/leads.service.ts'
import { OutboxService } from './outbox/outbox.service.ts'
import { DemosService } from './pipeline/demos.service.ts'
import { PipelineService } from './pipeline/pipeline.service.ts'
import { CustomerController } from './portals/customer.controller.ts'
import { AdminController } from './portals/admin.controller.ts'
import { DeskCatalogueController } from './portals/desk-catalogue.controller.ts'
import { DeskController } from './portals/desk.controller.ts'
import { PartnerController } from './portals/partner.controller.ts'
import { AssistantController, InsightsController } from './portals/insights.controller.ts'
import { PortalController } from './portals/portal.controller.ts'
import { ImportService } from './catalogue/import.service.ts'
import { SuppliersService } from './catalogue/suppliers.service.ts'
import { SuppliersController } from './portals/suppliers.controller.ts'
import { BookingService } from './booking/booking.service.ts'
import { CalendarController, PartnerMeetingsController, PublicBookingController } from './portals/booking.controller.ts'
import { DeskMarketingController, MarketingController } from './portals/marketing.controller.ts'
import { MarketingService } from './marketing/marketing.service.ts'
import { ConversationsService } from './conversations/conversations.service.ts'
import { PostmarkMail, SignedMail } from './conversations/mail.ts'
import { MailroomService } from './conversations/mailroom.service.ts'
import { MessagesController } from './portals/messages.controller.ts'
import { MyController } from './portals/my.controller.ts'
import { SalesController } from './portals/sales.controller.ts'
import { SalesService } from './insights/sales.service.ts'
import { WorkController } from './portals/work.controller.ts'
import { Clock, Db } from './shared/core.ts'
import { AuthGuard, ErrorFilter } from './shared/http.ts'
import { TicketsService } from './support/tickets.service.ts'
import { SweepService } from './sweep.service.ts'

@Module({
  imports: [DiscoveryModule],
  controllers: [ClosedController, ConnectionsController, IdentityController, AccountController, CustomerController, PortalController, MyController, PartnerController, SuppliersController, OfficeController, ReportEmailsController, ReportStopController, EarningsController, LevelsController, PushController, SandboxController, FinanceController, TaxController, HelpController, PublicHelpController, CommunityController, PublicFaqController, HelpDeskController, SalesController, MessagesController, MarketingController, DeskMarketingController, CalendarController, PartnerMeetingsController, PublicBookingController, DeskController, DeskCatalogueController, AdminController, WorkController, InsightsController, AssistantController],
  providers: [
    { provide: Db, useFactory: () => new Db() }, Clock, TestProvider, CheckoutService, CalendarService, SigningService, IdentityService, CatalogueService, LeadsService, PipelineService, OrdersService, PaymentsService, ApprovalsService, PayoutsService,
    ConnectionsService, FilesService, OutboxService, AccountService, SharesService, OrganizationService, FraudService, GrowthService, TicketsService, ListingService, SuppliersService, ImportService, QuotesService, DemosService, SweepService, EnablementService, QualificationService, CrmService, AdminService, PortalService, InsightsService, SalesService, AccountsService, BookingService, MarketingService, ConversationsService, MailroomService, SignedMail, PostmarkMail, AssistantService,
    { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout
  constructor(@Inject(SweepService) private sweep: SweepService, @Inject(OutboxService) private outbox: OutboxService) {}
  onApplicationBootstrap(): void {
    if (process.env.SWEEP === 'off') return
    const log = new Logger('Sweep')
    // Sending does not wait for the other jobs, and does not stop when one of them fails.
    this.timer = setInterval(() => { this.sweep.run().catch((e) => log.error(e)); this.outbox.deliver().catch((e) => log.error(e)) }, 60_000)
  }
  onApplicationShutdown(): void { clearInterval(this.timer) }
}

export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger: ['error', 'warn'] })
  // Amounts are bigint and travel as strings, so no client can round them.
  app.set('json replacer', (_key: string, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))
  app.disable('x-powered-by')
  // Files travel as base64 inside JSON, so a 10 MB file needs about 14 MB.
  app.useBodyParser('json', { limit: '15mb' })
  // The web server passes on the visitor's address, which limits and quote acceptance use.
  app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback')
  app.enableShutdownHooks()
  return app
}
