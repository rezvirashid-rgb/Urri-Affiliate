import { Controller, Delete, Get, HttpCode, Inject, Ip, Post, Put } from '@nestjs/common'
import { z } from 'zod'
import { Db, must } from '../shared/core.ts'
import { Audience, Id, Input, Public, Query, text } from '../shared/http.ts'
import { limit } from '../shared/limits.ts'

const Article = z.object({ topic: z.string().trim().max(60).default(''), title: text(200), body: text(10_000), audience: z.enum(['partner', 'customer', 'both']) })
const Asked = z.object({ q: z.string().max(300).default('') })

/** Answers whose title or text share words with what is being written, the best first. */
async function suggest(db: Db, who: 'partner' | 'customer', q: string) {
  const words = [...new Set(q.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [])].filter((w) => !COMMON.has(w)).slice(0, 12)
  if (!words.length) return { articles: [] }
  return { articles: await db.system((tx) => tx.rows(`SELECT a.id, a.title, a.body FROM core.help_articles a
    CROSS JOIN LATERAL (SELECT sum((strpos(lower(a.title), w) > 0)::int * 3 + (strpos(lower(a.body), w) > 0)::int) AS score FROM unnest($1::text[]) w) s
    WHERE a.audience IN ($2, 'both') AND s.score > 0 ORDER BY s.score DESC, a.updated_at DESC LIMIT 3`, [words, who])) }
}
const COMMON = new Set(['the', 'and', 'for', 'with', 'have', 'has', 'how', 'can', 'not', 'you', 'our', 'are', 'was', 'what', 'when', 'why', 'this', 'that', 'from', 'does'])

@Audience('partner', 'platform') @Controller('help')
export class HelpController {
  constructor(@Inject(Db) private db: Db) {}
  @Get() find(@Query(Asked) { q }: { q: string }) { return suggest(this.db, 'partner', q) }
}

/** Only answers meant for customers. */
@Controller('public/help')
export class PublicHelpController {
  constructor(@Inject(Db) private db: Db) {}
  @Public() @Get() async find(@Ip() ip: string, @Query(Asked) { q }: { q: string }) { await limit(`help:${ip}`, 120, 10); return suggest(this.db, 'customer', q) }
}

@Audience('platform') @Controller('desk/help-articles')
export class HelpDeskController {
  constructor(@Inject(Db) private db: Db) {}
  @Get() async list() { return { articles: await this.db.system((tx) => tx.rows(`SELECT * FROM core.help_articles ORDER BY title LIMIT 500`)) } }
  @Post() @HttpCode(204) async add(@Input(Article) a: z.infer<typeof Article>) { await this.db.system((tx) => tx.rows(`INSERT INTO core.help_articles (title, body, audience, topic) VALUES ($1, $2, $3, $4)`, [a.title, a.body, a.audience, a.topic])) }
  @Put(':id') @HttpCode(204) async change(@Id() id: string, @Input(Article) a: z.infer<typeof Article>) { await this.db.system((tx) => must(tx.row(`UPDATE core.help_articles SET title = $2, body = $3, audience = $4, topic = $5, updated_at = now() WHERE id = $1 RETURNING id`, [id, a.title, a.body, a.audience, a.topic]), 'Answer')) }
  @Delete(':id') @HttpCode(204) async remove(@Id() id: string) { await this.db.system((tx) => tx.rows(`DELETE FROM core.help_articles WHERE id = $1`, [id])) }
}
