import { Inject, Injectable } from '@nestjs/common'
import { type Actor, Clock, Db, must, recordEvent, RuleError } from '../shared/core.ts'
import { docusignReady, envelopeStatus, sendEnvelope, signedDocument } from './docusign.ts'
import { FilesService, type Upload } from './files.service.ts'

@Injectable()
export class SigningService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(FilesService) private files: FilesService) {}

  of(dealId: string) { return this.db.system((tx) => tx.rows(`SELECT label, status, created_at, file_id FROM core.signature_requests WHERE opportunity_id = $1 ORDER BY created_at DESC`, [dealId])) }

  /** Sends a PDF to the deal's customer contact. It is checked and kept like any other file for that customer first. */
  async send(actor: Actor, dealId: string, u: Upload): Promise<void> {
    if (!docusignReady()) throw new RuleError('Electronic signature is not set up')
    if (u.mime !== 'application/pdf') throw new RuleError('Choose a PDF')
    const to = await this.db.system(async (tx) => must(tx.row(`SELECT l.contact_name AS name, l.contact_email AS email FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id WHERE o.id = $1`, [dealId]), 'Deal'))
    await this.files.addToDeal(actor, dealId, u, 'contract', ['customer'])
    const envelope = await sendEnvelope({ label: u.label, pdf: u.data, name: to.name, email: to.email }).catch((e) => { console.error(e); throw new RuleError('DocuSign did not take the document. It is saved with the deal; try sending again later.') })
    await this.db.system(async (tx) => {
      await tx.rows(`INSERT INTO core.signature_requests (opportunity_id, envelope_id, label, status, created_by, created_at) VALUES ($1, $2, $3, 'sent', $4, $5)`, [dealId, envelope, u.label, actor.userId, this.clock.now()])
      await recordEvent(tx, actor, { type: 'deal.signature_asked', subject: ['deal', dealId], opportunityId: dealId, summary: `Sent for signature: ${u.label}` })
    })
  }

  /** Brings back documents that have been signed. */
  async collect(): Promise<void> {
    if (!docusignReady()) return
    const open = await this.db.system((tx) => tx.rows(`SELECT * FROM core.signature_requests WHERE status IN ('sent', 'delivered') LIMIT 100`))
    for (const r of open) {
      try {
        const status = await envelopeStatus(r.envelope_id)
        const bytes = status === 'completed' ? await signedDocument(r.envelope_id) : undefined
        await this.db.system(async (tx) => {
          const file = bytes && await this.files.store(tx, { label: `Signed: ${r.label}`.slice(0, 200), mime: 'application/pdf', data: bytes.toString('base64') }, { orgId: null, userId: r.created_by, purpose: 'contract', dealId: r.opportunity_id, visibleTo: ['customer'] })
          if (file) await tx.rows(`UPDATE core.files SET signed = true WHERE id = $1`, [file])
          await tx.rows(`UPDATE core.signature_requests SET status = $2, file_id = $3 WHERE id = $1`, [r.id, status, file ?? null])
        })
      } catch (e) { console.error(e) }
    }
  }
}
