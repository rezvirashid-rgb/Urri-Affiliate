import type { Row, Tx } from '@app/db'
import { addDays, addMonths } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { FilesService, type Upload } from '../files/files.service.ts'
import { type Actor, Clock, closeTask, Db, must, notify, openTask, recordEvent, requireActive, RuleError, toJson } from '../shared/core.ts'
import { assertHidden } from './catalogue.service.ts'

export const CONTENT_KINDS = ['overview', 'deck', 'video', 'use_case', 'success_story', 'comparison', 'pricing_guide', 'objection', 'faq', 'script', 'email', 'social', 'brochure', 'technical'] as const
export interface ContentInput { kind: (typeof CONTENT_KINDS)[number]; title: string; body?: string; link?: string; industry?: string; file?: Upload }
export interface CourseInput {
  id?: string; productId?: string; title: string; summary: string; passBps: number; validMonths?: number
  lessons: Array<{ title: string; body: string; link?: string }>; questions: Array<{ prompt: string; options: string[]; answer: number }>
}
const DAILY_ATTEMPTS = 3

/** Sales material and training. Nothing reaches a partner before the platform has checked it for a hidden company's name. */
@Injectable()
export class EnablementService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(FilesService) private files: FilesService) {}

  // Sales material ----------------------------------------------------------------
  /** A company sends its own material as it is. The platform rebrands it where needed. */
  async submitContent(me: Actor, offerId: string, c: ContentInput): Promise<{ id: string }> {
    this.assertFilled(c)
    return this.db.system(async (tx) => {
      await requireActive(tx, me)
      const offer = await must(tx.row(`SELECT ref FROM core.supplier_offers WHERE id = $1 AND supplier_org_id = $2`, [offerId, me.orgId]), 'Product')
      const row = await this.insert(tx, me, { ...c, offerId, status: 'submitted' })
      await openTask(tx, { key: `content:${row.id}`, kind: 'review_content', title: `Check sales material for ${offer.ref}: ${c.title}`, dueAt: addDays(this.clock.now(), 3) })
      await recordEvent(tx, me, { type: 'content.submitted', subject: ['content', row.id], supplierOrgId: me.orgId, summary: 'Sales material sent for review' })
      return row
    })
  }
  async publishContent(me: Actor, productId: string, c: ContentInput): Promise<{ id: string }> {
    this.assertFilled(c)
    return this.db.system(async (tx) => {
      await assertHidden(tx, productId, [c.title, c.body, c.link, c.industry])
      const row = await this.insert(tx, me, { ...c, productId, status: 'published' })
      if (row.file_id) await this.files.assertClean(tx, row.file_id, productId)
      await this.tellPartners(tx, productId, c.title)
      await recordEvent(tx, me, { type: 'content.published', subject: ['content', row.id], summary: 'Sales material published' })
      return { id: row.id }
    })
  }
  /** Approves company material, with corrected wording or a rebranded file if the original names the company. */
  async approveContent(me: Actor, id: string, edit: Partial<ContentInput> & { productId?: string }): Promise<void> {
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`SELECT c.*, s.product_id AS sold_as FROM core.content_items c LEFT JOIN core.current_sources s ON s.offer_id = c.offer_id WHERE c.id = $1 ORDER BY s.product_id = $2 DESC NULLS LAST LIMIT 1 FOR UPDATE OF c`, [id, edit.productId ?? null]), 'Material')
      if (c.status !== 'submitted') throw new RuleError('This material has already been reviewed')
      const productId = edit.productId ?? c.sold_as
      if (!productId) throw new RuleError('List the product first, then publish its material')
      const next = { title: edit.title ?? c.title, body: edit.body ?? c.body, link: edit.link ?? c.link, industry: edit.industry ?? c.industry }
      await assertHidden(tx, productId, Object.values(next))
      const fileId = edit.file ? await this.files.store(tx, edit.file, { orgId: me.orgId, userId: me.userId, purpose: 'content', productId }) : c.file_id
      if (fileId) await this.files.assertClean(tx, fileId, productId)
      await tx.rows(`UPDATE core.content_items SET product_id = $2, title = $3, body = $4, link = $5, industry = $6, file_id = $7, status = 'published' WHERE id = $1`, [id, productId, next.title, next.body, next.link, next.industry, fileId])
      await closeTask(tx, `content:${id}`)
      await notify(tx, { orgId: c.org_id, action: 'catalogue', title: `Your material "${c.title}" is published`, place: 'content' })
      await this.tellPartners(tx, productId, next.title)
      await recordEvent(tx, me, { type: 'content.published', subject: ['content', id], summary: 'Sales material published', details: { edited: Object.keys(edit).length > 0 } })
    })
  }
  async rejectContent(me: Actor, id: string, note: string): Promise<void> {
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`UPDATE core.content_items SET status = 'rejected', decision_note = $2 WHERE id = $1 AND status = 'submitted' RETURNING org_id, title`, [id, note]), 'Material waiting for review')
      await closeTask(tx, `content:${id}`)
      await notify(tx, { orgId: c.org_id, action: 'catalogue', title: `Your material "${c.title}" needs changes`, place: 'content', email: true })
      await recordEvent(tx, me, { type: 'content.rejected', subject: ['content', id], summary: 'Sales material rejected', details: { note } })
    })
  }
  async retireContent(me: Actor, id: string): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.content_items SET status = 'retired' WHERE id = $1 AND (org_id = $2 OR $3) AND status <> 'retired' RETURNING id`, [id, me.orgId, me.kind === 'platform'])), 'Material')
  }

  private assertFilled(c: ContentInput): void { if (!c.body && !c.link && !c.file) throw new RuleError('Add some text, a link or a file') }
  private async insert(tx: Tx, me: Actor, c: ContentInput & { offerId?: string; productId?: string; status: string }): Promise<Row & { id: string }> {
    const fileId = c.file ? await this.files.store(tx, c.file, { orgId: me.orgId, userId: me.userId, purpose: 'content', productId: c.productId }) : null
    return must(tx.row<Row & { id: string }>(`INSERT INTO core.content_items (product_id, offer_id, org_id, kind, title, body, link, file_id, industry, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, file_id`,
      [c.productId ?? null, c.offerId ?? null, me.orgId, c.kind, c.title, c.body ?? '', c.link ?? null, fileId, c.industry ?? null, c.status, this.clock.now()]), 'Material')
  }
  private async tellPartners(tx: Tx, productId: string, title: string): Promise<void> {
    for (const p of await tx.rows(`SELECT partner_org_id FROM core.partnerships WHERE product_id = $1 AND status = 'approved'`, [productId])) await notify(tx, { orgId: p.partner_org_id, action: 'catalogue', title: `New sales material: ${title}`, place: 'training' })
  }

  // Training ------------------------------------------------------------------------
  async saveCourse(me: Actor, c: CourseInput): Promise<{ id: string }> {
    for (const q of c.questions) if (q.answer >= q.options.length) throw new RuleError(`Choose the right answer for "${q.prompt}"`)
    return this.db.system(async (tx) => {
      if (c.productId) await assertHidden(tx, c.productId, [c.title, c.summary, ...c.lessons.flatMap((l) => [l.title, l.body, l.link]), ...c.questions.flatMap((q) => [q.prompt, ...q.options])])
      const values = [c.productId ?? null, c.title, c.summary, c.passBps, c.validMonths ?? null, toJson(c.lessons), toJson(c.questions)]
      const row = c.id
        ? await must(tx.row<{ id: string }>(`UPDATE core.courses SET product_id = $1, title = $2, summary = $3, pass_bps = $4, valid_months = $5, lessons = $6, questions = $7 WHERE id = $8 AND status <> 'retired' RETURNING id`, [...values, c.id]), 'Course')
        : await must(tx.row<{ id: string }>(`INSERT INTO core.courses (product_id, title, summary, pass_bps, valid_months, lessons, questions, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`, [...values, this.clock.now()]), 'Course')
      await recordEvent(tx, me, { type: 'course.saved', subject: ['course', row.id], summary: `Course "${c.title}" saved` })
      return { id: row.id }
    })
  }
  async setCourseStatus(me: Actor, id: string, status: 'published' | 'retired'): Promise<void> {
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`UPDATE core.courses SET status = $2 WHERE id = $1 RETURNING title, product_id`, [id, status]), 'Course')
      // Compulsory training with no course left would lock every partner out.
      if (status === 'retired' && c.product_id) await tx.rows(`UPDATE core.products p SET training_required = false WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM core.courses x WHERE x.product_id = p.id AND x.status = 'published')`, [c.product_id])
      if (status === 'published' && c.product_id) await this.tellPartners(tx, c.product_id, c.title)
      await recordEvent(tx, me, { type: `course.${status}`, subject: ['course', id], summary: `Course "${c.title}" ${status}` })
    })
  }

  async finishLesson(me: Actor, courseId: string, lesson: number): Promise<void> {
    const c = await this.open(me, courseId)
    if (lesson >= c.lessons.length) throw new RuleError('This course has no such lesson')
    await this.db.system((tx) => tx.rows(`INSERT INTO core.lesson_progress (user_id, course_id, lesson) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [me.userId, courseId, lesson]))
  }
  /** Marks the test. The answer key stays on the server; the person learns the score, not which answers were wrong. */
  async takeTest(me: Actor, courseId: string, answers: number[]): Promise<{ scoreBps: number; passed: boolean; ref: string | null }> {
    const c = await this.open(me, courseId)
    if (c.lessons_done.length < c.lessons.length) throw new RuleError('Finish every lesson first')
    const now = this.clock.now()
    return this.db.system(async (tx) => {
      await requireActive(tx, me)
      await tx.rows(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`test:${me.userId}:${courseId}`])
      const { n } = await must(tx.row(`SELECT count(*)::int AS n FROM core.course_results WHERE user_id = $1 AND course_id = $2 AND NOT passed AND taken_at > $3`, [me.userId, courseId, addDays(now, -1)]), 'Attempts')
      if (n >= DAILY_ATTEMPTS) throw new RuleError('You have used today’s attempts. Go through the lessons again and try tomorrow.')
      const { questions } = await must(tx.row(`SELECT questions FROM core.courses WHERE id = $1`, [courseId]), 'Course')
      if (answers.length !== questions.length) throw new RuleError('Answer every question')
      const right = questions.filter((q: { answer: number }, i: number) => q.answer === answers[i]).length
      const scoreBps = questions.length ? Math.floor((right * 10_000) / questions.length) : 10_000
      const passed = scoreBps >= c.pass_bps
      const r = await must(tx.row(`INSERT INTO core.course_results (course_id, user_id, org_id, score_bps, passed, taken_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, ref`,
        [courseId, me.userId, me.orgId, scoreBps, passed, now, passed && c.valid_months ? addMonths(now, c.valid_months) : null]), 'Result')
      if (passed) await recordEvent(tx, me, { type: 'course.passed', subject: ['course', courseId], partnerOrgId: me.orgId, summary: 'Certificate earned', details: { ref: r.ref, scoreBps } })
      return { scoreBps, passed, ref: passed ? r.ref : null }
    })
  }
  private open(me: Actor, courseId: string): Promise<Row> {
    return must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT * FROM partner_api.courses WHERE id = $1`, [courseId])), 'Course')
  }
}
