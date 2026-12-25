import { randomInt } from 'node:crypto'
import type { Row, Tx } from '@app/db'
import { addDays, addMonths } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { FilesService, type Upload } from '../files/files.service.ts'
import { type Actor, Clock, Db, must, notify, recordEvent, requireActive, RuleError, toJson } from '../shared/core.ts'
import { assertHidden } from './catalogue.service.ts'

export const CONTENT_KINDS = ['overview', 'deck', 'video', 'use_case', 'success_story', 'comparison', 'pricing_guide', 'objection', 'faq', 'script', 'email', 'social', 'brochure', 'technical'] as const
export interface ContentInput { kind: (typeof CONTENT_KINDS)[number]; title: string; body?: string; link?: string; industry?: string; file?: Upload }
export interface CourseInput {
  id?: string; productId?: string; title: string; summary: string; passBps: number; validMonths?: number
  titleBn?: string; basic?: boolean; ask?: number; again?: string
  lessons: Array<{ title: string; body: string; link?: string; titleBn?: string; bodyBn?: string; contentId?: string }>; questions: Array<{ prompt: string; options: string[]; answer: number; promptBn?: string; optionsBn?: string[] }>
}
const DAILY_ATTEMPTS = 3

/** Sales material and training. Nothing reaches a partner before it is checked for a hidden supplier's name. */
@Injectable()
export class EnablementService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(FilesService) private files: FilesService) {}

  // Sales material ----------------------------------------------------------------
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
  /** Replaces published material with a newer version. The old one is taken down and sellers are told. */
  async replaceContent(me: Actor, id: string, c: Omit<ContentInput, 'kind'>): Promise<{ id: string }> {
    this.assertFilled({ ...c, kind: 'overview' })
    return this.db.system(async (tx) => {
      const old = await must(tx.row(`UPDATE core.content_items SET status = 'retired' WHERE id = $1 AND status = 'published' AND product_id IS NOT NULL RETURNING product_id, kind, title, file_id`, [id]), 'Material')
      await assertHidden(tx, old.product_id, [c.title, c.body, c.link, c.industry])
      const row = await this.insert(tx, me, { ...c, kind: old.kind, productId: old.product_id, status: 'published' })
      if (row.file_id) await this.files.assertClean(tx, row.file_id, old.product_id)
      await tx.rows(`UPDATE core.content_items SET replaces_id = $2 WHERE id = $1`, [row.id, id])
      await this.tellPartners(tx, old.product_id, c.title, `Updated sales material: ${c.title}. Stop using the earlier version of "${old.title}".`)
      await recordEvent(tx, me, { type: 'content.replaced', subject: ['content', row.id], summary: 'Sales material replaced', details: { replaces: id } })
      return { id: row.id }
    })
  }
  async retireContent(id: string): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.content_items SET status = 'retired' WHERE id = $1 AND status <> 'retired' RETURNING id`, [id])), 'Material')
  }

  private assertFilled(c: ContentInput): void { if (!c.body && !c.link && !c.file) throw new RuleError('Add some text, a link or a file') }
  private async insert(tx: Tx, me: Actor, c: ContentInput & { offerId?: string; productId?: string; status: string }): Promise<Row & { id: string }> {
    const fileId = c.file ? await this.files.store(tx, c.file, { orgId: me.orgId, userId: me.userId, purpose: 'content', productId: c.productId }) : null
    return must(tx.row<Row & { id: string }>(`INSERT INTO core.content_items (product_id, offer_id, org_id, kind, title, body, link, file_id, industry, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, file_id`,
      [c.productId ?? null, c.offerId ?? null, me.orgId, c.kind, c.title, c.body ?? '', c.link ?? null, fileId, c.industry ?? null, c.status, this.clock.now()]), 'Material')
  }
  private async tellPartners(tx: Tx, productId: string, title: string, message = `New sales material: ${title}`): Promise<void> {
    for (const p of await tx.rows(`SELECT partner_org_id FROM core.partnerships WHERE product_id = $1 AND status = 'approved'`, [productId])) await notify(tx, { orgId: p.partner_org_id, action: 'catalogue', title: message, place: 'training' })
  }

  // Training ------------------------------------------------------------------------
  async saveCourse(me: Actor, c: CourseInput): Promise<{ id: string }> {
    for (const q of c.questions) if (q.answer >= q.options.length) throw new RuleError(`Choose the right answer for "${q.prompt}"`)
    return this.db.system(async (tx) => {
      if (c.productId) await assertHidden(tx, c.productId, [c.title, c.summary, ...c.lessons.flatMap((l) => [l.title, l.body, l.link]), ...c.questions.flatMap((q) => [q.prompt, ...q.options])])
      if (c.ask && c.ask > c.questions.length) throw new RuleError('You ask for more questions than the course has')
      const values = [c.productId ?? null, c.title, c.summary, c.passBps, c.validMonths ?? 12, toJson(c.lessons), toJson(c.questions), c.titleBn ?? null, !c.productId && !!c.basic, c.ask ?? null]
      const row = c.id
        ? await must(tx.row<{ id: string }>(`UPDATE core.courses SET product_id = $1, title = $2, summary = $3, pass_bps = $4, valid_months = $5, lessons = $6, questions = $7, title_bn = $8, basic = $9, ask = $10,
            version = version + CASE WHEN status = 'published' THEN 1 ELSE 0 END WHERE id = $11 AND status <> 'retired' RETURNING id`, [...values, c.id]), 'Course')
        : await must(tx.row<{ id: string }>(`INSERT INTO core.courses (product_id, title, summary, pass_bps, valid_months, lessons, questions, title_bn, basic, ask, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`, [...values, this.clock.now()]), 'Course')
      // A change that matters asks everyone to pass again, by the date chosen.
      if (c.again && c.id) await tx.rows(`UPDATE core.courses SET needs_version = version, redo_by = $2 WHERE id = $1`, [c.id, c.again])
      await tx.rows(`DELETE FROM core.test_papers WHERE course_id = $1`, [row.id])
      await recordEvent(tx, me, { type: 'course.saved', subject: ['course', row.id], summary: `Course "${c.title}" saved` })
      return { id: row.id }
    })
  }
  async setCourseStatus(me: Actor, id: string, status: 'published' | 'retired'): Promise<void> {
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`UPDATE core.courses SET status = $2, published_at = CASE WHEN $2 = 'published' THEN coalesce(published_at, $3) ELSE published_at END WHERE id = $1 RETURNING title, product_id`, [id, status, this.clock.now()]), 'Course')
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
      const course = await must(tx.row(`SELECT questions, ask, version FROM core.courses WHERE id = $1`, [courseId]), 'Course')
      const picks = await this.picks(tx, me.userId, courseId, course)
      if (answers.length !== picks.length) throw new RuleError('Answer every question')
      const missed = picks.filter((q, i) => course.questions[q].answer !== answers[i])
      const scoreBps = picks.length ? Math.floor(((picks.length - missed.length) * 10_000) / picks.length) : 10_000
      const passed = scoreBps >= c.pass_bps
      await tx.rows(`DELETE FROM core.test_papers WHERE user_id = $1 AND course_id = $2`, [me.userId, courseId])
      const r = await must(tx.row(`INSERT INTO core.course_results (course_id, user_id, org_id, score_bps, passed, taken_at, expires_at, version, missed) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, ref`,
        [courseId, me.userId, me.orgId, scoreBps, passed, now, passed && c.valid_months ? addMonths(now, c.valid_months) : null, course.version, missed]), 'Result')
      if (passed) await recordEvent(tx, me, { type: 'course.passed', subject: ['course', courseId], partnerOrgId: me.orgId, summary: 'Certificate earned', details: { ref: r.ref, scoreBps } })
      return { scoreBps, passed, ref: passed ? r.ref : null }
    })
  }
  /** Which questions this person's next test has. With a set to draw from, each attempt is different and shuffled. */
  private async picks(tx: Tx, userId: string, courseId: string, course: Row): Promise<number[]> {
    const all: number[] = course.questions.map((_: unknown, i: number) => i)
    if (!course.ask) return all
    const kept = await tx.row(`SELECT picks FROM core.test_papers WHERE user_id = $1 AND course_id = $2`, [userId, courseId])
    if (kept) return kept.picks
    const picks = all.map((i) => [randomInt(1_000_000), i] as const).sort((a, b) => a[0] - b[0]).slice(0, course.ask).map(([, i]) => i)
    await tx.rows(`INSERT INTO core.test_papers (user_id, course_id, picks) VALUES ($1, $2, $3)`, [userId, courseId, picks])
    return picks
  }
  /** The questions of the next test, in the order to answer them. The answers stay on the server. */
  async paper(me: Actor, courseId: string): Promise<unknown[]> {
    await this.open(me, courseId)
    return this.db.system(async (tx) => {
      const course = await must(tx.row(`SELECT questions, ask FROM core.courses WHERE id = $1`, [courseId]), 'Course')
      return (await this.picks(tx, me.userId, courseId, course)).map((i) => { const { answer: _, ...question } = course.questions[i]; return question })
    })
  }
  private open(me: Actor, courseId: string): Promise<Row> {
    return must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT * FROM partner_api.courses WHERE id = $1`, [courseId])), 'Course')
  }
}
