import { randomBytes } from 'node:crypto'
import { type ArgumentsHost, Body, type CanActivate, Catch, type ExceptionFilter, type ExecutionContext, HttpException, Inject, Injectable, Logger, Param, type PipeTransform, Query as NestQuery, SetMetadata, UnauthorizedException, ForbiddenException, createParamDecorator } from '@nestjs/common'
import { type Action, ORG_ROLES, STAFF_AREAS, staffMay, PERMISSIONS } from '@app/domain'
import { Reflector } from '@nestjs/core'
import type { Request, Response } from 'express'
import { z, type ZodType } from 'zod'
import { IdentityService } from '../identity/identity.service.ts'
import { type Actor, Db, type OrgKind, type Role } from './core.ts'
import { useLimits } from './limits.ts'

const AUDIENCE = 'audience'
export const ROLES = 'roles'
const CAN = 'can'
/** Which kind of organization may call this. Routes without it are refused unless marked @Public. */
export const Audience = (...kinds: OrgKind[]) => SetMetadata(AUDIENCE, kinds)
export const Public = () => SetMetadata(AUDIENCE, 'public')
/** Platform roles allowed in addition to admin. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles)
/** The kind of work a partner or company member's role must cover. Platform routes use @Roles. */
export const Can = (action: Action) => SetMetadata(CAN, action)
export const Me = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor<OrgKind> => ctx.switchToHttp().getRequest().actor)

/** The key to a customer's own pages: a private link, or `me` with a signed-in session. */
export interface PortalKey { token: string; session?: string }
const bearer = (req: Request) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
export const Key = createParamDecorator((_: unknown, ctx: ExecutionContext): PortalKey => { const req = ctx.switchToHttp().getRequest<Request>(); return { token: String(req.params.token), session: bearer(req) } })

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private reflector: Reflector, @Inject(IdentityService) private identity: IdentityService, @Inject(Db) db: Db) { useLimits(db) }
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()]
    const audience = this.reflector.getAllAndOverride<OrgKind[] | 'public' | undefined>(AUDIENCE, targets)
    if (audience === 'public') return true
    const req = ctx.switchToHttp().getRequest<Request & { actor?: Actor<OrgKind> }>()
    const token = bearer(req)
    const actor = token ? await this.identity.actorFor(token) : undefined
    if (!actor) throw new UnauthorizedException('Please sign in')
    if (!audience?.includes(actor.kind)) throw new ForbiddenException('Not available for your account')
    // Until two-step sign-in is set up, only the account's own pages answer.
    if (actor.setUpTwoStep && !req.path.startsWith('/auth/')) throw new HttpException({ message: 'Set up two-step sign-in to continue', setUpTwoStep: true }, 403)
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets)
    const may = actor.kind === 'platform' && req.method !== 'GET' && !req.path.startsWith('/auth/') ? staffMay(actor.role, req.path, roles) : 'yes'
    if (may === 'outside_area') throw new ForbiddenException(`Your role (${ORG_ROLES.platform[actor.role]?.label}) does not include this. Ask a Super admin.`)
    // Reading a page that needs a role is refused too.
    if (may === 'needs_role' || (actor.kind === 'platform' && req.method === 'GET' && roles && actor.role !== 'admin' && !roles.includes(actor.role) && !STAFF_AREAS[actor.role]?.test(req.path))) throw new ForbiddenException(`This needs the ${roles!.join(' or ') || 'admin'} role`)
    const action = this.reflector.getAllAndOverride<Action | undefined>(CAN, targets)
    if (action && actor.kind !== 'platform' && !(actor.can ?? []).includes(action)) {
      const who = await this.identity.admins(actor.orgId)
      throw new ForbiddenException(`Your role (${ORG_ROLES[actor.kind][actor.role]?.label ?? actor.role}) does not include "${PERMISSIONS[action]}". Ask ${who.join(' or ') || 'the owner of your organization'}.`)
    }
    // A test key reaches the practice records and nothing else.
    if (token!.startsWith('key_test_') && !req.path.startsWith('/test/')) throw new ForbiddenException('A test key works only on the /test addresses')
    // A key works with business data. Changing the team or the account itself needs a person.
    if (token!.startsWith('key_') && (action === 'team' || action === 'account' || action === 'approve')) throw new ForbiddenException('API keys cannot change the team or account')
    // A team member changes only what they can see, so a colleague's referral cannot be reached by its number.
    const reach = actor.kind === 'partner' && req.method !== 'GET' && /^\/(?:partner|account)\/(leads|deals|demos|quotes|prospects|tasks)\/([0-9a-f-]{36})/.exec(req.path)
    // A finished task is no longer in the partner's view, so putting it back checks for itself whose it was and who finished it.
    if (reach && !(reach[1] === 'tasks' && req.path.endsWith('/reopen')) && !(await this.identity.canSee(actor, reach[1] as 'deals', reach[2]!))) throw new HttpException('Not found', 404)
    req.actor = actor
    return true
  }
}

class ZodPipe implements PipeTransform {
  constructor(private schema: ZodType) {}
  transform(value: unknown): unknown {
    const r = this.schema.safeParse(value ?? {})
    if (r.success) return r.data
    throw new HttpException({ message: r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ') }, 422)
  }
}
/** Validated request body. */
export const Input = (schema: ZodType) => Body(new ZodPipe(schema))
export const Id = (name = 'id') => Param(name, new ZodPipe(z.uuid()))

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private log = new Logger('Error')
  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>()
    if (error instanceof HttpException) {
      const body = error.getResponse()
      const { message, needCode, setUpTwoStep } = body as { message?: unknown; needCode?: boolean; setUpTwoStep?: boolean }
      res.status(error.getStatus()).json({ message: typeof body === 'string' ? body : message ?? error.message, ...(needCode && { needCode }), ...(setUpTwoStep && { setUpTwoStep }) })
      return
    }
    // Details stay in the server log: a database error could name a supplier. The reference finds them there.
    const reference = randomBytes(4).toString('hex')
    this.log.error(`[${reference}] ${error instanceof Error ? error.stack : String(error)}`)
    res.status(500).json({ message: 'Something went wrong on our side. Please try again.', reference })
  }
}

/** Validated query string. */
export const Query = (schema: ZodType) => NestQuery(new ZodPipe(schema))

/** A long list is read a page at a time, so that nothing is out of reach. */
export const Paging = z.object({ page: z.coerce.number().int().min(1).max(100_000).catch(1) })
export const offset = (page: number | undefined, size: number) => ((page ?? 1) - 1) * size
/** What a list can be searched and narrowed by. */
export const Listing = Paging.extend({ q: z.string().trim().max(100).catch(''), status: z.string().trim().max(40).catch('') })
export const like = (q: string | undefined) => `%${(q ?? '').replace(/[\\%_]/g, '\\$&')}%`

// Reusable fields
export const uuid = z.uuid()
export const text = (max = 2000) => z.string().trim().min(1, 'Required').max(max)
export const optionalText = (max = 2000) => z.string().trim().max(max).optional().transform((v) => v || undefined)
export const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code')
export const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code')
export const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'))
export const link = z.string().trim().max(500).regex(/^https:\/\/\S+$/, 'Use a link that starts with https://')
export const day = z.iso.date()
export const when = z.iso.datetime({ offset: true })
export const tags = z.array(z.string().trim().min(1).max(60)).max(30)
export const amount = z.string().trim().min(1, 'Required')
export const bps = z.number().int().min(0).max(10_000)
