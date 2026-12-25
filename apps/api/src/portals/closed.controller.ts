import { staffMay } from '@app/domain'
import { Controller, Get, Inject, RequestMethod } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { Audience, Me, ROLES } from '../shared/http.ts'
import type { Actor, Role } from '../shared/core.ts'

/** Which changes this member of staff cannot make, read from the same rules that refuse them. */
@Audience('platform') @Controller('desk')
export class ClosedController {
  constructor(@Inject(DiscoveryService) private discovery: DiscoveryService, @Inject(Reflector) private reflector: Reflector) {}
  @Get('closed') closed(@Me() me: Actor): string[] {
    if (me.role === 'admin') return []
    const out: string[] = []
    for (const { instance } of this.discovery.getControllers()) {
      if (!instance) continue
      const type = instance.constructor, base = String(Reflect.getMetadata('path', type) ?? '')
      for (const name of Object.getOwnPropertyNames(type.prototype)) {
        const handler = type.prototype[name], method = handler && Reflect.getMetadata('method', handler) as RequestMethod | undefined
        if (method === undefined || method === RequestMethod.GET) continue
        const path = `/${base}/${Reflect.getMetadata('path', handler)}`.replace(/\/+/g, '/').replace(/\/$/, '')
        if (!path.startsWith('/desk/') && path !== '/desk') continue
        const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [handler, type])
        // An example address stands for the real one, so the area rules read it the same way.
        if (staffMay(me.role, path.replace(/:[^/]+/g, '0'), roles) !== 'yes') out.push(`${RequestMethod[method]} ^${path.replace(/:[^/]+/g, '[^/]+')}$`)
      }
    }
    return out
  }
}
