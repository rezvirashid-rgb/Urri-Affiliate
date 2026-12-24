import { Controller, Get, Headers, HttpCode, Inject, Post } from '@nestjs/common'
import { z } from 'zod'
import { type Actor, Db } from '../shared/core.ts'
import { Audience, country, Input, Me, optionalText, Public, text } from '../shared/http.ts'
import { IdentityService } from './identity.service.ts'

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'))
const Register = z.object({
  kind: z.enum(['partner', 'supplier']), orgName: text(200), country, website: optionalText(200),
  brandWords: z.array(z.string().trim().min(2).max(60)).max(20).optional(), industries: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  about: optionalText(), name: text(120), email, password: z.string().min(10, 'Use at least 10 characters').max(200),
})
const Login = z.object({ email, password: z.string().max(200) })

@Controller('auth')
export class IdentityController {
  constructor(@Inject(IdentityService) private identity: IdentityService, @Inject(Db) private db: Db) {}

  @Public() @Post('register') register(@Input(Register) body: z.infer<typeof Register>) { return this.identity.register(body) }
  @Public() @Post('login') @HttpCode(200) login(@Input(Login) body: z.infer<typeof Login>) { return this.identity.login(body.email, body.password) }
  @Audience('platform', 'partner', 'supplier') @Post('logout') @HttpCode(204)
  async logout(@Headers('authorization') header: string) { await this.identity.logout(header.slice(7)) }
  @Audience('platform', 'partner', 'supplier') @Get('me')
  async me(@Me() me: Actor) {
    const org = await this.db.system((tx) => tx.row(`SELECT status FROM core.organizations WHERE id = $1`, [me.orgId]))
    return { name: me.userName, orgName: me.orgName, kind: me.kind, role: me.role, orgStatus: org!.status }
  }
}
