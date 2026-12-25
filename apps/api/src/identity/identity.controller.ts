import { Controller, Get, Headers, HttpCode, Inject, Ip, Param, Post, Put } from '@nestjs/common'
import { ORG_ROLES } from '@app/domain'
import { z } from 'zod'
import { type Actor, Db, type OrgKind } from '../shared/core.ts'
import { Audience, country, email, Input, limit, Me, optionalText, Public, tags, text } from '../shared/http.ts'
import { IdentityService } from './identity.service.ts'

export const PARTNER_TYPES = ['individual', 'freelancer', 'consultant', 'agency', 'implementer', 'reseller', 'distributor', 'creator', 'specialist', 'customer'] as const
const password = z.string().min(10, 'Use at least 10 characters').max(200)
const Register = z.object({
  kind: z.enum(['partner', 'customer']).default('partner'), code: optionalText(40), orgName: text(200), country, website: optionalText(200), partnerType: z.enum(PARTNER_TYPES).optional(),
  industries: tags.optional(), about: optionalText(), name: text(120), email, password,
})
const Login = z.object({ email, password: z.string().max(200) })
const Join = z.object({ name: text(120), password, orgName: optionalText(200), country: country.optional() })

@Audience('platform', 'partner', 'customer') @Controller('auth')
export class IdentityController {
  constructor(@Inject(IdentityService) private identity: IdentityService, @Inject(Db) private db: Db) {}

  @Public() @Post('register') register(@Ip() ip: string, @Input(Register) body: z.infer<typeof Register>) { limit(`register:${ip}`, 20, 60); return this.identity.register(body) }
  @Public() @Post('login') @HttpCode(200) login(@Input(Login) body: z.infer<typeof Login>) { return this.identity.login(body.email, body.password) }
  @Public() @Post('forgot') @HttpCode(204) forgot(@Ip() ip: string, @Input(z.object({ email })) b: { email: string }) { limit(`forgot:${ip}`, 20, 60); limit(`forgot:${b.email}`, 3, 60); return this.identity.forgotPassword(b.email) }
  @Public() @Post('reset/:token') @HttpCode(204) reset(@Param('token') token: string, @Input(z.object({ password })) b: { password: string }) { return this.identity.resetPassword(token, b.password) }
  @Public() @Post('verify/:token') @HttpCode(204) verify(@Param('token') token: string, @Headers('authorization') header?: string) { return this.identity.verifyEmail(token, header?.slice(7)) }
  @Public() @Get('invites/:token') invite(@Param('token') token: string) { return this.identity.readInvite(token) }
  @Public() @Post('invites/:token') accept(@Param('token') token: string, @Input(Join) b: z.infer<typeof Join>) { return this.identity.acceptInvite(token, b) }

  @Post('logout') @HttpCode(204) async logout(@Headers('authorization') header: string) { await this.identity.logout(header.slice(7)) }
  @Post('verify') @HttpCode(204) resend(@Me() me: Actor<OrgKind>) { limit(`verify:${me.userId}`, 3, 60); return this.identity.resendVerification(me) }
  @Get('me') async me(@Me() me: Actor<OrgKind>) {
    const r = (await this.db.system((tx) => tx.row(`SELECT o.status, u.email, u.phone, u.notify_email, u.email_verified_at IS NOT NULL AS verified, (SELECT count(*)::int FROM core.notifications n WHERE n.user_id = u.id AND n.read_at IS NULL) AS unread FROM core.organizations o, core.users u WHERE o.id = $1 AND u.id = $2`, [me.orgId, me.userId])))!
    return { id: me.userId, name: me.userName, email: r.email, phone: r.phone, notifyEmail: r.notify_email, emailVerified: r.verified, unread: r.unread, orgName: me.orgName, kind: me.kind, role: me.role, can: ORG_ROLES[me.kind][me.role]?.can ?? [], orgStatus: r.status }
  }
  @Put('me') @HttpCode(204) async profile(@Me() me: Actor<OrgKind>, @Input(z.object({ name: text(120), phone: optionalText(40), notifyEmail: z.boolean() })) b: { name: string; phone?: string; notifyEmail: boolean }) {
    await this.db.system((tx) => tx.rows(`UPDATE core.users SET name = $2, phone = $3, notify_email = $4 WHERE id = $1`, [me.userId, b.name, b.phone ?? null, b.notifyEmail]))
  }
  @Put('password') @HttpCode(204) password(@Me() me: Actor<OrgKind>, @Headers('authorization') header: string, @Input(z.object({ current: z.string().max(200), password })) b: { current: string; password: string }) { return this.identity.changePassword(me, b.current, b.password, header.slice(7)) }

  @Get('notifications') notifications(@Me() me: Actor<OrgKind>) { return this.db.system((tx) => tx.rows(`SELECT id::text, title, opportunity_id, place, created_at, read_at FROM core.notifications WHERE user_id = $1 AND org_id = $2 ORDER BY id DESC LIMIT 100`, [me.userId, me.orgId])) }
  @Post('notifications/read') @HttpCode(204) async read(@Me() me: Actor<OrgKind>) { await this.db.system((tx) => tx.rows(`UPDATE core.notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [me.userId])) }
}
