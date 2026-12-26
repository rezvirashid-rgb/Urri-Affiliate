import { me, PLATFORM } from '@/lib/api.ts'
import { GUIDES } from '@/lib/guides.ts'

const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** A guide as one page that can be saved, printed or passed on. The team's guide is for the team. */
export async function GET(_: Request, { params }: { params: Promise<{ who: string }> }) {
  const { who } = await params
  const guide = Object.hasOwn(GUIDES, who) ? GUIDES[who as keyof typeof GUIDES] : undefined
  if (!guide || (who === 'desk' && (await me())?.kind !== 'platform')) return new Response('Not found', { status: 404 })
  const body = guide.parts.map((p) => `<h2>${safe(p.title)}</h2>${p.tasks.map((t) => `<h3>${safe(t.title)}</h3><ol>${t.steps.map((s) => `<li>${safe(s)}</li>`).join('')}</ol>`).join('')}`).join('')
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safe(guide.name)}</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:40em;margin:2em auto;padding:0 1em;color:#1a1a2e}h1,h2{color:#2e2a72}h3{margin-bottom:0}</style><h1>${safe(PLATFORM)}: ${safe(guide.name)}</h1><p>${safe(guide.intro)}</p>${body}</html>`
  return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-disposition': `attachment; filename="${who}-guide.html"` } })
}
