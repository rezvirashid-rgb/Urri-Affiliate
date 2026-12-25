import { signatureState } from './signature.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { Row, Tx } from '@app/db'
import { Inject, Injectable } from '@nestjs/common'
import type { Response } from 'express'
import { getObject, putObject, scanner, storageReady, virusIn } from './storage.ts'
import { hiddenNames } from '../catalogue/catalogue.service.ts'
import { type Actor, Clock, Db, must, NotFound, openTask, recordEvent, requireActive, RuleError } from '../shared/core.ts'

export const MAX_FILE = 10 * 1024 * 1024
export const PURPOSES = ['content', 'image', 'verification', 'requirement', 'proposal', 'contract', 'purchase_order', 'nda', 'other', 'ticket'] as const
export type Purpose = (typeof PURPOSES)[number]
type Side = 'partner' | 'customer'
const starts = (b: Buffer, ...bytes: number[]) => bytes.every((x, i) => b[i] === x)
const zip = (b: Buffer) => starts(b, 0x50, 0x4b, 3, 4)
/** Accepted types, each recognised by its content rather than by what the sender claims. */
const TYPES: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString() === '%PDF-', 'image/png': (b) => starts(b, 0x89, 0x50, 0x4e, 0x47), 'image/jpeg': (b) => starts(b, 0xff, 0xd8, 0xff),
  'image/webp': (b) => b.subarray(8, 12).toString() === 'WEBP', 'text/plain': (b) => !b.includes(0), 'text/csv': (b) => !b.includes(0),
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': zip, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': zip, 'application/vnd.openxmlformats-officedocument.presentationml.presentation': zip,
}
export interface Upload { label: string; mime: string; data: string }

/** A file row with its bytes, wherever they are kept. */
const withBytes = async (f: Row): Promise<Row> => (f.bytes ? f : { ...f, bytes: await getObject(f.storage_key) })

@Injectable()
export class FilesService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  /** Stores the bytes. Callers decide who may see the file. */
  async store(tx: Tx, u: Upload, f: { orgId: string | null; userId: string | null; purpose: Purpose; dealId?: string; productId?: string; supplierId?: string; visibleTo?: Side[]; status?: 'delivered' | 'held' }): Promise<string> {
    const bytes = Buffer.from(u.data, 'base64')
    if (!bytes.length) throw new RuleError('The file is empty')
    if (bytes.length > MAX_FILE) throw new RuleError('Files can be up to 10 MB')
    if (!TYPES[u.mime]?.(bytes)) throw new RuleError('Use a PDF, Word, Excel, PowerPoint, text, PNG, JPEG or WebP file')
    if (f.purpose === 'image' && !u.mime.startsWith('image/')) throw new RuleError('Use a PNG, JPEG or WebP picture')
    if (scanner()) {
      const found = await virusIn(bytes).catch((e) => { console.error(e); throw new RuleError('Files cannot be checked just now. Try again in a few minutes.') })
      if (found) throw new RuleError(`This file was refused: the virus scanner found ${found}`)
    }
    const signing = u.mime === 'application/pdf' && ['contract', 'nda', 'purchase_order'].includes(f.purpose) ? signatureState(bytes) : 'none'
    if (signing === 'changed') throw new RuleError('This document was changed after it was signed, or its signature cannot be read. Upload the signed file exactly as you received it.')
    // Saved outside first. If the record then fails, an unused copy stays in storage and nothing points at it.
    const key = storageReady() ? `files/${randomUUID()}` : null
    if (key) await putObject(key, bytes)
    const { id } = await must(tx.row(
      `INSERT INTO core.files (org_id, user_id, purpose, label, mime, size, sha256, bytes, opportunity_id, product_id, visible_to, status, created_at, supplier_org_id, storage_key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
      [f.orgId, f.userId, f.purpose, u.label, u.mime, bytes.length, createHash('sha256').update(bytes).digest('hex'), key ? null : bytes, f.dealId ?? null, f.productId ?? null, f.visibleTo ?? [], f.status ?? 'delivered', this.clock.now(), f.supplierId ?? null, key]), 'File')
    if (signing === 'intact') await tx.rows(`UPDATE core.files SET signed = true WHERE id = $1`, [id])
    return id
  }

  /** Adds a document to a deal. On a hidden product, a partner's file for the customer waits for a person to check it. */
  async addToDeal(actor: Actor | { customer: true }, dealId: string, u: Upload, purpose: Purpose, visibleTo: Side[]): Promise<{ id: string; status: 'delivered' | 'held' }> {
    return this.db.system(async (tx) => {
      const me: Side | 'platform' = 'customer' in actor ? 'customer' : actor.kind
      if (!('customer' in actor)) await requireActive(tx, actor)
      const deal = await must(tx.row(`SELECT o.*, p.brand_mode FROM core.opportunities o JOIN core.products p ON p.id = o.product_id WHERE o.id = $1`, [dealId]), 'Deal')
      const others = visibleTo.filter((v) => v !== me)
      const status = deal.brand_mode === 'platform' && me !== 'platform' && me !== 'customer' && others.length ? 'held' as const : 'delivered' as const
      const id = await this.store(tx, u, { orgId: 'customer' in actor ? null : actor.orgId, userId: 'customer' in actor ? null : actor.userId, purpose, dealId, visibleTo: others, status })
      if (me === 'platform') await this.assertClean(tx, id, deal.product_id)
      if (status === 'held') await openTask(tx, { key: `file:${id}`, kind: 'review_file', title: `Check a file before it is shared: ${deal.ref}`, opportunityId: dealId, dueAt: new Date(this.clock.now().getTime() + 86_400_000) })
      const readers = status === 'held' ? [] : others.filter((o): o is 'partner' => o === 'partner')
      await recordEvent(tx, 'customer' in actor ? 'customer' : actor, { type: 'deal.file_added', subject: ['file', id], opportunityId: dealId, visibleTo: readers, summary: `Document added (${purpose.replace('_', ' ')})`, details: { label: u.label, status } })
      return { id, status }
    })
  }

  /** Looks for a hidden company's name in the raw file and its label. It cannot read text inside pictures or compressed parts, so a person still opens the file. */
  async assertClean(tx: Tx, fileId: string, productId: string | null): Promise<void> {
    const names = await hiddenNames(tx, productId)
    if (!names.length) return
    const f = await withBytes(await must(tx.row(`SELECT label, bytes, storage_key FROM core.files WHERE id = $1`, [fileId]), 'File'))
    const raw = (f.bytes as Buffer).toString('latin1').toLowerCase()
    const hit = names.find((n) => { const k = n.toLowerCase(); return k.length > 3 && (f.label.toLowerCase().includes(k) || raw.includes(k) || raw.includes([...k].join('\0'))) })
    if (hit) throw new RuleError(`This file contains the hidden company's name ("${hit}"). Upload a cleaned version.`)
  }

  async review(actor: Actor, fileId: string, decision: 'release' | 'block'): Promise<void> {
    await this.db.system(async (tx) => {
      const f = await must(tx.row(`SELECT f.*, o.product_id AS deal_product FROM core.files f JOIN core.opportunities o ON o.id = f.opportunity_id WHERE f.id = $1 FOR UPDATE OF f`, [fileId]), 'File')
      if (f.status !== 'held') throw new RuleError('This file has already been checked')
      if (decision === 'release') await this.assertClean(tx, fileId, f.deal_product)
      await tx.rows(`UPDATE core.files SET status = $2, decided_by = $3 WHERE id = $1`, [fileId, decision === 'release' ? 'delivered' : 'blocked', actor.userId])
      await tx.rows(`UPDATE core.tasks SET status = 'done' WHERE dedupe_key = $1`, [`file:${fileId}`])
      await recordEvent(tx, actor, { type: decision === 'release' ? 'file.released' : 'file.blocked', subject: ['file', fileId], opportunityId: f.opportunity_id, visibleTo: decision === 'release' ? f.visible_to.filter((v: string) => v === 'partner') : [], summary: decision === 'release' ? 'Document shared' : 'Document not shared' })
    })
  }

  /** Reads a file the caller's own view already lists. `seen` runs under the caller's database role. */
  async open(fileId: string, seen: () => Promise<Row | undefined>): Promise<Row> {
    if (!(await seen())) throw new NotFound('File')
    return withBytes(await must(this.db.system((tx) => tx.row(`SELECT label, mime, bytes, storage_key FROM core.files WHERE id = $1`, [fileId])), 'File'))
  }
  send(res: Response, f: Row): void {
    const name = f.label.replace(/[^\w .-]+/g, '_').slice(0, 80)
    res.set({ 'content-type': f.mime, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'content-disposition': `${f.mime.startsWith('image/') ? 'inline' : 'attachment'}; filename="${name}"` }).send(f.bytes)
  }
}
