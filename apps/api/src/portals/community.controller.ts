import { addBusinessDays, screenText } from '@app/domain'
import { Controller, Get, HttpCode, Inject, Post, Put } from '@nestjs/common'
import type { Tx } from '@app/db'
import { z } from 'zod'
import { hiddenNames } from '../catalogue/catalogue.service.ts'
import { type Actor, Clock, closeTask, Db, must, notify, openTask, requireActive, RuleError } from '../shared/core.ts'
import { Audience, Id, Input, Me, Public, Query, text } from '../shared/http.ts'
import { limit } from '../shared/limits.ts'

type Poster = Actor<'platform' | 'partner' | 'customer'>
const Board = z.enum(['partner', 'customer'])
const Search = z.object({ q: z.string().max(100).default(''), board: Board.optional() })
const Question = z.object({ title: text(160), body: text(4000), board: Board.optional() })
const Answer = z.object({ body: text(4000) })
const Accept = z.object({ answerId: z.uuid() })
const Decision = z.object({ status: z.enum(['shown', 'removed']) })
const BOARD_PAGE = { partner: 'help/community', customer: 'help/community', platform: 'community' } as const

/** A post with contact details, a link or a hidden supplier's name is read by the team before others see it. */
async function held(tx: Tx, words: string): Promise<boolean> {
  return screenText(words, { supplierIdentifiers: await hiddenNames(tx, null) }).length > 0
}

/** Questions and answers between people who use the platform. Each side reads only its own board; the desk reads both. */
@Audience('partner', 'customer', 'platform') @Controller('community')
export class CommunityController {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  /** Which board this person may read. The desk chooses; everyone else has their own. */
  private board(me: Poster, chosen?: 'partner' | 'customer') { return me.kind === 'platform' ? chosen : me.kind }

  /** Frequent answers for this kind of person, grouped by topic. */
  @Get('faq') async faq(@Me() me: Poster) {
    return { articles: await this.db.system((tx) => tx.rows(`SELECT id, topic, title, body, audience FROM core.help_articles WHERE $1::text IS NULL OR audience IN ($1, 'both') ORDER BY topic, title LIMIT 500`, [me.kind === 'platform' ? null : me.kind])) }
  }

  @Get() async list(@Me() me: Poster, @Query(Search) { q, board }: z.infer<typeof Search>) {
    // A person sees their own post while it waits to be checked. The desk sees what is waiting.
    return { questions: await this.db.system((tx) => tx.rows(
      `SELECT p.id, p.board, p.title, p.author, p.from_team, p.status, p.created_at, p.accepted_id IS NOT NULL AS answered, p.user_id = $2 AS mine,
         (SELECT count(*)::int FROM core.community_posts a WHERE a.parent_id = p.id AND a.status = 'shown') AS answers,
         (SELECT count(*)::int FROM core.community_posts a WHERE a.parent_id = p.id AND a.status = 'held') AS waiting
       FROM core.community_posts p WHERE p.parent_id IS NULL AND ($1::text IS NULL OR p.board = $1)
         AND (p.status = 'shown' OR p.status = 'held' AND (p.user_id = $2 OR $3))
         AND ($4 = '' OR strpos(lower(p.title || ' ' || p.body), lower($4)) > 0)
       ORDER BY p.status = 'held' DESC, p.created_at DESC LIMIT 200`, [this.board(me, board) ?? null, me.userId, me.kind === 'platform', q])) }
  }

  @Get(':id') async one(@Me() me: Poster, @Id() id: string) {
    return this.db.system(async (tx) => {
      const seen = (rows: any[]) => rows.filter((p) => p.status === 'shown' || p.status === 'held' && (p.user_id === me.userId || me.kind === 'platform')).map(({ user_id, org_id, ...p }) => ({ ...p, mine: user_id === me.userId }))
      const [question] = seen(await tx.rows(`SELECT * FROM core.community_posts WHERE id = $1 AND parent_id IS NULL AND ($2::text IS NULL OR board = $2)`, [id, this.board(me) ?? null]))
      if (!question) await must(Promise.resolve(undefined), 'Question')
      const answers = seen(await tx.rows(`SELECT * FROM core.community_posts WHERE parent_id = $1 ORDER BY created_at, id`, [id]))
      return { question, answers: answers.sort((a, b) => Number(b.id === question.accepted_id) - Number(a.id === question.accepted_id)) }
    })
  }

  private async add(tx: Tx, me: Poster, post: { board: string; parentId?: string; title?: string; body: string }) {
    await requireActive(tx, me)
    const team = me.kind === 'platform'
    const status = !team && await held(tx, `${post.title ?? ''}\n${post.body}`) ? 'held' : 'shown'
    // Only a first name is shown, so that members do not learn who else sells or buys here.
    const row = await must(tx.row(`INSERT INTO core.community_posts (board, parent_id, org_id, user_id, author, from_team, title, body, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [post.board, post.parentId ?? null, me.orgId, me.userId, team ? 'Team' : me.userName.split(' ')[0], team, post.title ?? '', post.body, status, this.clock.now()]), 'Post')
    if (status === 'held') await openTask(tx, { key: `post:${row.id}`, kind: 'review_post', title: `Check a community post by ${me.userName}`, dueAt: addBusinessDays(this.clock.now(), 1, 'BD') })
    return { id: row.id as string, status }
  }

  @Post() async ask(@Me() me: Poster, @Input(Question) b: z.infer<typeof Question>) {
    const board = this.board(me, b.board)
    if (!board) throw new RuleError('Choose who the question is for')
    await limit(`post:${me.userId}`, 10, 60)
    return this.db.system((tx) => this.add(tx, me, { board, title: b.title, body: b.body }))
  }

  private async question(tx: Tx, me: Poster, id: string) {
    return must(tx.row(`SELECT * FROM core.community_posts WHERE id = $1 AND parent_id IS NULL AND status = 'shown' AND ($2::text IS NULL OR board = $2)`, [id, this.board(me) ?? null]), 'Question')
  }

  private async tellAsker(tx: Tx, q: any, by: string) {
    if (q.user_id !== by) await notify(tx, { orgId: q.org_id, userId: q.user_id, category: 'team', title: `New answer to your question: ${q.title}`, place: `${BOARD_PAGE[q.board as 'partner' | 'customer']}/${q.id}` })
  }

  @Post(':id/answers') async answer(@Me() me: Poster, @Id() id: string, @Input(Answer) b: z.infer<typeof Answer>) {
    await limit(`post:${me.userId}`, 10, 60)
    return this.db.system(async (tx) => {
      const q = await this.question(tx, me, id)
      const made = await this.add(tx, me, { board: q.board as string, parentId: id, body: b.body })
      if (made.status === 'shown') await this.tellAsker(tx, q, me.userId)
      return made
    })
  }

  /** The person who asked, or the desk, marks the answer that solved it. */
  @Post(':id/accept') @HttpCode(204) async accept(@Me() me: Poster, @Id() id: string, @Input(Accept) b: z.infer<typeof Accept>) {
    await this.db.system(async (tx) => {
      const q = await this.question(tx, me, id)
      if (q.user_id !== me.userId && me.kind !== 'platform') throw new RuleError('Only the person who asked can choose the answer')
      await must(tx.row(`SELECT 1 FROM core.community_posts WHERE id = $1 AND parent_id = $2 AND status = 'shown'`, [b.answerId, id]), 'Answer')
      await tx.rows(`UPDATE core.community_posts SET accepted_id = $2 WHERE id = $1`, [id, b.answerId])
    })
  }

  /** The team publishes a post that was waiting, or takes one down. Records are kept either way. */
  @Put(':id/status') @Audience('platform') @HttpCode(204) async decide(@Me() me: Poster, @Id() id: string, @Input(Decision) b: z.infer<typeof Decision>) {
    await this.db.system(async (tx) => {
      const before = await must(tx.row(`SELECT * FROM core.community_posts WHERE id = $1`, [id]), 'Post')
      await tx.rows(`UPDATE core.community_posts SET status = $2 WHERE id = $1`, [id, b.status])
      if (b.status === 'removed') await tx.rows(`UPDATE core.community_posts SET accepted_id = NULL WHERE accepted_id = $1`, [id])
      await closeTask(tx, `post:${id}`)
      if (before.status === 'held' && b.status === 'shown' && before.parent_id) await this.tellAsker(tx, await must(tx.row(`SELECT * FROM core.community_posts WHERE id = $1`, [before.parent_id]), 'Question'), before.user_id)
    })
  }
}

/** Answers a visitor may read before having an account. */
@Controller('public/faq')
export class PublicFaqController {
  constructor(@Inject(Db) private db: Db) {}
  @Public() @Get() async list() { return { articles: await this.db.system((tx) => tx.rows(`SELECT id, topic, title, body FROM core.help_articles WHERE audience IN ('customer', 'both') ORDER BY topic, title LIMIT 200`)) } }
}
