import type { Tx } from '@app/db'
import { RuleError } from './core.ts'

/** The one check behind every way of starting a new sale. Open deals and money already earned never depend on it. */
export async function assertQualified(tx: Tx, userId: string, orgId: string, productId: string, now: Date): Promise<void> {
  const missing = await tx.rows(`SELECT title FROM core.missing_courses($1, $2, $3, $4)`, [userId, orgId, productId, now])
  if (missing.length) throw new RuleError(`Pass ${missing.map((c) => `"${c.title}"`).join(' and ')} first, under Training`)
}

/** Whether anyone in this organization may sell the product today. */
export async function hasQualifiedSeller(tx: Tx, orgId: string, productId: string, now: Date): Promise<boolean> {
  return !!(await tx.row(`SELECT 1 FROM core.memberships m WHERE m.org_id = $1 AND m.status = 'active' AND NOT EXISTS (SELECT 1 FROM core.missing_courses(m.user_id, m.org_id, $2, $3))`, [orgId, productId, now]))
}
