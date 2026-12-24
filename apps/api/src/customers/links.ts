import { randomBytes } from 'node:crypto'
import type { Tx } from '@app/db'
import { addDays } from '@app/domain'
import { hashToken } from '../identity/identity.service.ts'
import { appUrl } from '../shared/core.ts'

const LINK_DAYS = 180
/** Opens the customer's private page for everything bought through one partner. Send it only to the customer. */
export async function portalLink(tx: Tx, customerId: string, partnerOrgId: string, now: Date, place = ''): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await tx.rows(`INSERT INTO core.customer_links (token_hash, customer_id, partner_org_id, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)`, [hashToken(token), customerId, partnerOrgId, now, addDays(now, LINK_DAYS)])
  return appUrl(`/c/${token}${place}`)
}
