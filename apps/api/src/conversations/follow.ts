import type { Row, Tx } from '@app/db'

/** When a lead becomes a deal, the talk and the meetings that led to it move along. */
export async function followToDeal(tx: Tx, lead: Row, dealId: string): Promise<void> {
  await tx.rows(`UPDATE core.conversations SET opportunity_id = $1, partner_org_id = $2, product_id = coalesce(product_id, $5) WHERE id = (
    SELECT id FROM core.conversations WHERE kind = 'customer' AND opportunity_id IS NULL AND (enquiry_id = $3 OR (partner_org_id = $2 AND contact_email = $4 AND product_id = $5)) ORDER BY enquiry_id IS NOT DISTINCT FROM $3 DESC, last_at DESC LIMIT 1)`,
    [dealId, lead.partner_org_id, lead.enquiry_id, lead.contact_email, lead.product_id])
  await tx.rows(`UPDATE core.demos SET opportunity_id = $1, partner_org_id = $2 WHERE opportunity_id IS NULL AND product_id = $5 AND (enquiry_id = $3 OR (partner_org_id = $2 AND contact_email = $4))`,
    [dealId, lead.partner_org_id, lead.enquiry_id, lead.contact_email, lead.product_id])
}
