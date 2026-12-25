import { type ArgumentsHost, Body, type CanActivate, Catch, type ExceptionFilter, type ExecutionContext, HttpException, Inject, Injectable, Logger, Param, type PipeTransform, Query as NestQuery, SetMetadata, UnauthorizedException, ForbiddenException, createParamDecorator } from '@nestjs/common'
import { type Action, ORG_ROLES, STAFF_AREAS, STAFF_SHARED } from '@app/domain'
import { Reflector } from '@nestjs/core'
import type { Request, Response } from 'express'
import { z, type ZodType } from 'zod'
import { IdentityService } from '../identity/identity.service.ts'
import type { Actor, OrgKind, Role } from './core.ts'

const AUDIENCE = 'audience'
const ROLES = 'roles'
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
  constructor(@Inject(Reflector) private reflector: Reflector, @Inject(IdentityService) private identity: IdentityService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()]
    const audience = this.reflector.getAllAndOverride<OrgKind[] | 'public' | undefined>(AUDIENCE, targets)
    if (audience === 'public') return true
    const req = ctx.switchToHttp().getRequest<Request & { actor?: Actor<OrgKind> }>()
    const token = bearer(req)
    const actor = token ? await this.identity.actorFor(token) : undefined
    if (!actor) throw new UnauthorizedException('Please sign in')
    if (!audience?.includes(actor.kind)) throw new ForbiddenException('Not available for your account')
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets)
    const area = actor.kind === 'platform' && req.method !== 'GET' && !req.path.startsWith('/auth/') ? STAFF_AREAS[actor.role] : undefined
    if (area && !area.test(req.path) && !STAFF_SHARED.test(req.path)) throw new ForbiddenException(`Your role (${ORG_ROLES.platform[actor.role]?.label}) does not include this. Ask a Super admin.`)
    // A specialist's own area is theirs to run, including what otherwise needs an admin.
    if (!area?.test(req.path) && roles && actor.role !== 'admin' && !roles.includes(actor.role)) throw new ForbiddenException(`This needs the ${roles.join(' or ') || 'admin'} role`)
    const action = this.reflector.getAllAndOverride<Action | undefined>(CAN, targets)
    if (action && actor.kind !== 'platform' && !(actor.can ?? []).includes(action)) throw new ForbiddenException(`Your role (${ORG_ROLES[actor.kind][actor.role]?.label ?? actor.role}) does not include this. Ask an admin in your team.`)
    // A key works with business data. Changing the team or the account itself needs a person.
    if (token!.startsWith('key_') && (action === 'team' || action === 'account' || action === 'approve')) throw new ForbiddenException('API keys cannot change the team or account')
    // A team member changes only what they can see, so a colleague's referral cannot be reached by its number.
    const reach = actor.kind === 'partner' && req.method !== 'GET' && /^\/(?:partner|account)\/(leads|deals|demos|quotes|prospects|tasks)\/([0-9a-f-]{36})/.exec(req.path)
    if (reach && !(await this.identity.canSee(actor, reach[1] as 'deals', reach[2]!))) throw new HttpException('Not found', 404)
    req.actor = actor
    return true
  }
}

/** Slows down anyone hammering a public form. Counts are per server and reset on restart. RATE_LIMITS=off is for tests and demo data. */
const hits = new Map<string, { n: number; until: number }>()
export function limit(key: string, max: number, minutes: number): void {
  if (process.env.RATE_LIMITS === 'off') return
  const now = Date.now(), seen = hits.get(key)
  if (hits.size > 50_000) hits.clear()
  if (!seen || seen.until < now) { hits.set(key, { n: 1, until: now + minutes * 60_000 }); return }
  if (++seen.n > max) throw new HttpException('Too many requests. Please try again later.', 429)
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
      const { message, needCode } = body as { message?: unknown; needCode?: boolean }
      res.status(error.getStatus()).json({ message: typeof body === 'string' ? body : message ?? error.message, ...(needCode && { needCode }) })
      return
    }
    // Details stay in the server log: a database error could name a supplier.
    this.log.error(error instanceof Error ? error.stack : String(error))
    res.status(500).json({ message: 'Something went wrong on our side. Please try again.' })
  }
}

/** Validated query string. */
export const Query = (schema: ZodType) => NestQuery(new ZodPipe(schema))

/** A long list is read a page at a time, so that nothing is out of reach. */
export const Paging = z.object({ page: z.coerce.number().int().min(1).max(100_000).catch(1) })
export const offset = (page: number | undefined, size: number) => ((page ?? 1) - 1) * size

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
