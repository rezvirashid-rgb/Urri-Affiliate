import { whatsappReady } from '../outbox/whatsapp.ts'
import { Query as NestQuery } from '@nestjs/common'
import { googleReady, googleUrl } from './google.ts'
import { smsReady } from './sms.ts'
import { Controller, Get, Headers, HttpCode, Inject, Ip, Param, Post, Put, Delete, Header } from '@nestjs/common'
import { z } from 'zod'
import { type Actor, Db, type OrgKind, CATEGORIES } from '../shared/core.ts'
import { Audience, country, email, Input, Me, optionalText, Public, tags, text, Id } from '../shared/http.ts'
import { IdentityService } from './identity.service.ts'
import { limit } from '../shared/limits.ts'

export const PARTNER_TYPES = ['individual', 'freelancer', 'consultant', 'agency', 'implementer', 'reseller', 'distributor', 'creator', 'specialist', 'customer'] as const
const password = z.string().min(10, 'Use at least 10 characters').max(200)
const Register = z.object({
  kind: z.enum(['partner', 'customer']).default('partner'), code: optionalText(40), orgName: optionalText(200), country, website: optionalText(200), partnerType: z.enum(PARTNER_TYPES).optional(),
  industries: tags.optional(), about: optionalText(), name: text(120), email, password,
  accountType: z.enum(['individual', 'organization']).default('organization'), mobile: optionalText(40), legalName: optionalText(200), businessType: optionalText(60),
  contactEmail: email.or(z.literal('')).optional().transform((v) => v || undefined), contactPhone: optionalText(40), address: optionalText(300), representativeName: optionalText(120), representativeRole: optionalText(120),
  acceptTerms: z.boolean().optional(),
}).superRefine((r, ctx) => { if (r.kind === 'partner' && !r.acceptTerms) ctx.addIssue({ code: 'custom', path: ['acceptTerms'], message: 'Accept the terms to continue' }) })
const Login = z.object({ email, password: z.string().max(200), code: optionalText(20) })
const Join = z.object({ name: optionalText(120), email: email.optional(), password, orgName: optionalText(200), country: country.optional() })

const adult = (d: string) => { const then = new Date(d); then.setFullYear(then.getFullYear() + 18); return then <= new Date() }
const Person = z.object({ name: text(120), phone: optionalText(40), notifyEmail: z.boolean(), address: optionalText(300),
  dateOfBirth: z.iso.date().or(z.literal('')).optional().transform((v) => v || undefined).refine((v) => !v || adult(v), 'You must be 18 or older') })

@Audience('platform', 'partner', 'customer') @Controller('auth')
export class IdentityController {
  constructor(@Inject(IdentityService) private identity: IdentityService, @Inject(Db) private db: Db) {}

  @Public() @Post('register/drafts') @HttpCode(204) async saveDraft(@Ip() ip: string, @Input(z.object({ email, data: z.record(z.string().max(60), z.string().max(2000)).refine((d) => Object.keys(d).length <= 30, 'Too much') })) b: { email: string; data: Record<string, string> }) { await limit(`draft:${ip}`, 5, 60); await this.identity.saveDraft(b.email, b.data) }
  @Public() @Get('register/drafts/:token') async draft(@Ip() ip: string, @Param('token') token: string) { await limit(`draft-read:${ip}`, 30, 10); return this.identity.readDraft(token.slice(0, 100)) }
  @Public() @Post('register') async register(@Ip() ip: string, @Input(Register) body: z.infer<typeof Register>) { await limit(`register:${ip}`, 20, 60); return this.identity.register({ ...body, orgName: body.accountType === 'individual' && body.kind === 'partner' ? body.name : body.orgName ?? body.name }) }
  @Public() @Get('google') google(@NestQuery('redirect') redirect = '', @NestQuery('state') state = '') { return { ready: googleReady(), url: googleReady() && redirect ? googleUrl(redirect, state) : null } }
  @Public() @Post('google') @HttpCode(200) async googleSignIn(@Ip() ip: string, @Input(z.object({ code: z.string().min(1).max(2000), redirectUri: z.url().max(500) })) b: { code: string; redirectUri: string }, @Headers('x-device') device?: string) {
    await limit(`google:${ip}`, 30, 15)
    return this.identity.googleLogin(b.code, b.redirectUri, device)
  }
  @Public() @Post('login') @HttpCode(200) async login(@Ip() ip: string, @Input(Login) body: z.infer<typeof Login>, @Headers('x-device') device?: string, @Headers('x-device-mark') mark?: string) { const session = await this.identity.login(body.email, body.password, body.code, device, ip); await this.identity.markDevice(body.email, mark); return session }
  @Public() @Post('forgot') @HttpCode(204) async forgot(@Ip() ip: string, @Input(z.object({ email })) b: { email: string }) { await limit(`forgot:${ip}`, 20, 60); await limit(`forgot:${b.email}`, 3, 60); return this.identity.forgotPassword(b.email) }
  @Public() @Post('reset/:token') @HttpCode(204) reset(@Param('token') token: string, @Input(z.object({ password })) b: { password: string }) { return this.identity.resetPassword(token, b.password) }
  @Public() @Post('verify/:token') @HttpCode(204) verify(@Param('token') token: string, @Headers('authorization') header?: string) { return this.identity.verifyEmail(token, header?.slice(7)) }
  @Public() @Get('invites/:token') invite(@Param('token') token: string) { return this.identity.readInvite(token) }
  @Public() @Post('invites/:token/decline') @HttpCode(204) decline(@Param('token') token: string) { return this.identity.declineInvite(token) }
  @Public() @Post('invites/:token') accept(@Param('token') token: string, @Input(Join) b: z.infer<typeof Join>) { return this.identity.acceptInvite(token, b) }

  @Get('security') security(@Me() me: Actor<OrgKind>, @Headers('authorization') header: string) { return this.identity.security(me.userId, header.slice(7)) }
  @Post('two-step') startTwoStep(@Me() me: Actor<OrgKind>) { return this.identity.startTwoStep(me) }
  @Post('two-step/confirm') @HttpCode(204) confirmTwoStep(@Me() me: Actor<OrgKind>, @Input(z.object({ code: z.string().trim().min(6).max(20) })) b: { code: string }) { return this.identity.confirmTwoStep(me, b.code) }
  @Post('two-step/off') @HttpCode(204) stopTwoStep(@Me() me: Actor<OrgKind>, @Input(z.object({ password: z.string().max(200) })) b: { password: string }) { return this.identity.stopTwoStep(me, b.password) }
  @Delete('sessions/:id') @HttpCode(204) endSession(@Me() me: Actor<OrgKind>, @Id() id: string) { return this.identity.endSession(me.userId, id) }
  @Post('sessions/others') @HttpCode(204) endOthers(@Me() me: Actor<OrgKind>, @Headers('authorization') header: string) { return this.identity.endOtherSessions(me.userId, header.slice(7)) }
  @Get('my-data') @Header('content-disposition', 'attachment; filename="my-data.json"') myData(@Me() me: Actor<OrgKind>) { return this.identity.myData(me.userId) }
  @Get('notification-settings') async noticeSettings(@Me() me: Actor<OrgKind>) {
    const chosen = await this.db.system((tx) => tx.rows(`SELECT category, in_app, email FROM core.notification_prefs WHERE user_id = $1`, [me.userId]))
    return CATEGORIES.map((category) => ({ category, in_app: true, email: true, ...chosen.find((c) => c.category === category) }))
  }
  @Put('notification-settings') @HttpCode(204) async setNotices(@Me() me: Actor<OrgKind>, @Input(z.object({ category: z.enum(CATEGORIES), inApp: z.boolean().default(false), email: z.boolean().default(false) })) b: { category: string; inApp: boolean; email: boolean }) {
    await this.db.system((tx) => tx.rows(`INSERT INTO core.notification_prefs (user_id, category, in_app, email) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, category) DO UPDATE SET in_app = $3, email = $4`, [me.userId, b.category, b.inApp, b.email]))
  }
  @Post('logout') @HttpCode(204) async logout(@Headers('authorization') header: string) { await this.identity.logout(header.slice(7)) }
  @Post('switch') @HttpCode(204) switchTo(@Me() me: Actor<OrgKind>, @Headers('authorization') header: string, @Input(z.object({ orgId: z.uuid() })) b: { orgId: string }) { return this.identity.switchTo(me, b.orgId, header.slice(7)) }
  @Audience('partner') @Post('personal') @HttpCode(204) personal(@Me() me: Actor, @Input(z.object({ country, acceptTerms: z.literal(true, 'Accept the terms to continue') })) b: { country: string }) { return this.identity.openPersonal(me, b.country) }
  @Post('verify') @HttpCode(204) async resend(@Me() me: Actor<OrgKind>) { await limit(`verify:${me.userId}`, 3, 60); return this.identity.resendVerification(me) }
  @Get('me') async me(@Me() me: Actor<OrgKind>) {
    const r = (await this.db.system((tx) => tx.row(`SELECT o.status, o.account_type, u.address, o.status_reason, o.reactivation_asked_at, o.close_asked_at, to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, u.email, u.phone, u.notify_email, u.email_verified_at IS NOT NULL AS verified, u.phone_verified_at IS NOT NULL AS phone_verified, u.whatsapp_at IS NOT NULL AS whatsapp, (SELECT count(*)::int FROM core.notifications n WHERE n.user_id = u.id AND n.read_at IS NULL) AS unread FROM core.organizations o, core.users u WHERE o.id = $1 AND u.id = $2`, [me.orgId, me.userId])))!
    return { id: me.userId, name: me.userName, email: r.email, phone: r.phone, notifyEmail: r.notify_email, emailVerified: r.verified, phoneVerified: r.phone_verified, smsReady: smsReady(), whatsappReady: whatsappReady(), whatsapp: r.whatsapp, setUpTwoStep: !!me.setUpTwoStep, unread: r.unread, orgName: me.orgName, orgId: me.orgId, accountType: r.account_type, statusReason: r.status_reason, reactivationAskedAt: r.reactivation_asked_at, closeAskedAt: r.close_asked_at, address: r.address, dateOfBirth: r.date_of_birth, accounts: await this.identity.accounts(me.userId), kind: me.kind, role: me.role, can: me.can ?? [], orgStatus: r.status }
  }
  @Post('phone/send') @HttpCode(204) async sendCode(@Me() me: Actor<OrgKind>) { await limit(`sms:${me.userId}`, 5, 60); return this.identity.sendPhoneCode(me.userId) }
  @Post('phone/verify') @HttpCode(204) verifyPhone(@Me() me: Actor<OrgKind>, @Input(z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the six figures from the message') })) b: { code: string }) { return this.identity.verifyPhone(me.userId, b.code) }
  @Put('me/whatsapp') @HttpCode(204) async whatsapp(@Me() me: Actor<OrgKind>, @Input(z.object({ on: z.boolean() })) b: { on: boolean }) { await this.db.system((tx) => tx.rows(`UPDATE core.users SET whatsapp_at = CASE WHEN $2 THEN coalesce(whatsapp_at, now()) END WHERE id = $1`, [me.userId, b.on])) }
  @Put('me/language') @HttpCode(204) async language(@Me() me: Actor<OrgKind>, @Input(z.object({ language: z.enum(['en', 'bn']) })) b: { language: string }) {
    await this.db.system((tx) => tx.rows(`UPDATE core.users SET language = $2 WHERE id = $1`, [me.userId, b.language]))
  }
  @Put('me') @HttpCode(204) async profile(@Me() me: Actor<OrgKind>, @Input(Person) b: z.infer<typeof Person>) {
    await this.db.system((tx) => tx.rows(`UPDATE core.users SET phone_verified_at = CASE WHEN phone IS DISTINCT FROM $3 THEN NULL ELSE phone_verified_at END, name = $2, phone = $3, notify_email = $4, address = $5, date_of_birth = $6 WHERE id = $1`, [me.userId, b.name, b.phone ?? null, b.notifyEmail, b.address ?? null, b.dateOfBirth ?? null]))
  }
  @Put('password') @HttpCode(204) password(@Me() me: Actor<OrgKind>, @Headers('authorization') header: string, @Input(z.object({ current: z.string().max(200), password })) b: { current: string; password: string }) { return this.identity.changePassword(me, b.current, b.password, header.slice(7)) }

  @Get('notifications') notifications(@Me() me: Actor<OrgKind>) { return this.db.system((tx) => tx.rows(`SELECT id::text, title, opportunity_id, place, created_at, read_at FROM core.notifications WHERE user_id = $1 AND org_id = $2 ORDER BY id DESC LIMIT 100`, [me.userId, me.orgId])) }
  @Post('notifications/read') @HttpCode(204) async read(@Me() me: Actor<OrgKind>) { await this.db.system((tx) => tx.rows(`UPDATE core.notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [me.userId])) }
}
