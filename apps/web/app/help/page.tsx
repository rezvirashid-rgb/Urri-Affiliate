import { Faq, GuideText, SearchHelp } from '@/components/help.tsx'
import { Front } from '@/components/front.tsx'
import { api } from '@/lib/api.ts'
import { GUIDES } from '@/lib/guides.ts'

export const metadata = { title: 'Help', description: 'How to find a product, ask about it, or join as a sales partner.' }
export default async function Help({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams
  const r = await api('/public/faq')
  const { articles } = r.ok ? await r.json() : { articles: [] }
  return <Front><h1>Help</h1><SearchHelp q={q} />
    <section><h2>{GUIDES.visitor.name}</h2><GuideText guide={GUIDES.visitor} /><p><a href="/download/guide/visitor" download>Download this guide</a></p></section>
    <section><h2>Common questions</h2><Faq articles={articles} q={q} /></section></Front>
}
