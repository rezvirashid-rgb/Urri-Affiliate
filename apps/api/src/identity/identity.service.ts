import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { HttpException, Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import { type Actor, Clock, Db, must, recordEvent, RuleError } from '../shared/core.ts'

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>
const SESSION_DAYS = 14
const MAX_ATTEMPTS = 10
const WINDOW_MS = 15 * 60_000

export const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest()
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await derive(password, salt, 64)).toString('base64')}`
}
async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split('.').map((s) => Buffer.from(s, 'base64'))
  return timingSafeEqual(await derive(password, salt!, 64), hash!)
}
const DUMMY = hashPassword(randomBytes(8).toString('hex'))

@Injectable()
export class IdentityService {
  /** Failed sign-ins per email. Kept in memory, so it resets on restart and is per server. */
  private attempts = new Map<string, { count: number; until: number }>()
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  async register(input: { kind: 'partner' | 'supplier'; orgName: string; country: string; website?: string; brandWords?: string[]; industries?: string[]; about?: string; name: string; email: string; password: string }): Promise<{ token: string }> {
    const password = await hashPassword(input.password)
    return this.db.system(async (tx) => {
      if (await tx.row(`SELECT 1 FROM core.users WHERE email = $1`, [input.email])) throw new RuleError('An account with this email already exists')
      const org = await must(tx.row(
        `INSERT INTO core.organizations (kind, name, country, website, brand_words, industries, about) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [input.kind, input.orgName, input.country, input.website ?? null, input.brandWords ?? [], input.industries ?? [], input.about ?? '']), 'Organization')
      const user = await must(tx.row(`INSERT INTO core.users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id`, [input.email, input.name, password]), 'User')
      await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, 'admin')`, [user.id, org.id])
      await recordEvent(tx, { userId: user.id, userName: input.name, orgId: org.id, orgName: input.orgName, kind: input.kind, role: 'admin' },
        { type: 'organization.registered', subject: ['organization', org.id], summary: `New ${input.kind} registered`, details: { name: input.orgName } })
      return { token: await this.startSession(tx, user.id, org.id) }
    })
  }

  async login(email: string, password: string): Promise<{ token: string }> {
    const now = Date.now()
    const tries = this.attempts.get(email)
    if (tries && tries.until > now && tries.count >= MAX_ATTEMPTS) throw new HttpException('Too many attempts. Try again in 15 minutes.', 429)
    const user = await this.db.system((tx) => tx.row(
      `SELECT u.id, u.password_hash, m.org_id FROM core.users u JOIN core.memberships m ON m.user_id = u.id WHERE u.email = $1 LIMIT 1`, [email]))
    // Check a password even for unknown emails, so timing does not reveal who has an account.
    const ok = await passwordMatches(password, user?.password_hash ?? (await DUMMY))
    if (!user || !ok) {
      if (this.attempts.size > 10_000) this.attempts.clear()
      this.attempts.set(email, { count: tries && tries.until > now ? tries.count + 1 : 1, until: tries && tries.until > now ? tries.until : now + WINDOW_MS })
      throw new UnauthorizedException('Email or password is incorrect')
    }
    this.attempts.delete(email)
    return { token: await this.db.system((tx) => this.startSession(tx, user.id, user.org_id)) }
  }

  async logout(token: string): Promise<void> {
    await this.db.system((tx) => tx.rows(`DELETE FROM core.sessions WHERE token_hash = $1`, [hashToken(token)]))
  }

  async actorFor(token: string): Promise<Actor | undefined> {
    const r = await this.db.system((tx) => tx.row(
      `SELECT u.id, u.name, o.id AS org_id, o.name AS org_name, o.kind, m.role
       FROM core.sessions s JOIN core.users u ON u.id = s.user_id JOIN core.organizations o ON o.id = s.org_id
       JOIN core.memberships m ON m.user_id = u.id AND m.org_id = o.id
       WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)]))
    return r && { userId: r.id, userName: r.name, orgId: r.org_id, orgName: r.org_name, kind: r.kind, role: r.role }
  }

  private async startSession(tx: Parameters<Parameters<Db['system']>[0]>[0], userId: string, orgId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url')
    await tx.rows(`INSERT INTO core.sessions (token_hash, user_id, org_id, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4))`, [hashToken(token), userId, orgId, SESSION_DAYS])
    return token
  }

  /** Approve, suspend or reactivate an organization. */
  async setOrgStatus(actor: Actor, orgId: string, status: 'active' | 'suspended', reason?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const org = await must(tx.row(`SELECT status, kind FROM core.organizations WHERE id = $1 FOR UPDATE`, [orgId]), 'Organization')
      if (org.kind === 'platform') throw new RuleError('The platform organization cannot be changed')
      if (status === 'suspended' && !reason) throw new RuleError('Give a reason for the suspension')
      await tx.rows(`UPDATE core.organizations SET status = $2 WHERE id = $1`, [orgId, status])
      await recordEvent(tx, actor, { type: 'organization.status_changed', subject: ['organization', orgId], summary: `Organization ${status === 'active' ? 'approved' : 'suspended'}`, details: { from: org.status, to: status, reason } })
    })
  }
}
