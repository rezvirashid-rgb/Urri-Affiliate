import { type ArgumentsHost, Body, type CanActivate, Catch, type ExceptionFilter, type ExecutionContext, HttpException, Inject, Injectable, Logger, Param, type PipeTransform, SetMetadata, UnauthorizedException, ForbiddenException, createParamDecorator } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request, Response } from 'express'
import { z, type ZodType } from 'zod'
import { IdentityService } from '../identity/identity.service.ts'
import type { Actor, OrgKind, Role } from './core.ts'

const AUDIENCE = 'audience'
const ROLES = 'roles'
/** Which kind of organization may call this. Routes without it are refused unless marked @Public. */
export const Audience = (...kinds: OrgKind[]) => SetMetadata(AUDIENCE, kinds)
export const Public = () => SetMetadata(AUDIENCE, 'public')
/** Platform roles allowed in addition to admin. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles)
export const Me = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => ctx.switchToHttp().getRequest().actor)

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private reflector: Reflector, @Inject(IdentityService) private identity: IdentityService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()]
    const audience = this.reflector.getAllAndOverride<OrgKind[] | 'public' | undefined>(AUDIENCE, targets)
    if (audience === 'public') return true
    const req = ctx.switchToHttp().getRequest<Request & { actor?: Actor }>()
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const actor = token ? await this.identity.actorFor(token) : undefined
    if (!actor) throw new UnauthorizedException('Please sign in')
    if (!audience?.includes(actor.kind)) throw new ForbiddenException('Not available for your account')
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets)
    if (roles && actor.role !== 'admin' && !roles.includes(actor.role)) throw new ForbiddenException(`This needs the ${roles.join(' or ') || 'admin'} role`)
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
      res.status(error.getStatus()).json({ message: typeof body === 'string' ? body : (body as { message?: unknown }).message ?? error.message })
      return
    }
    // Details stay in the server log: a database error could name a supplier.
    this.log.error(error instanceof Error ? error.stack : String(error))
    res.status(500).json({ message: 'Something went wrong on our side. Please try again.' })
  }
}

// Reusable fields
export const text = (max = 2000) => z.string().trim().min(1, 'Required').max(max)
export const optionalText = (max = 2000) => z.string().trim().max(max).optional().transform((v) => v || undefined)
export const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code')
export const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code')
export const amount = z.string().trim().min(1, 'Required')
export const bps = z.number().int().min(0).max(10_000)
