import { Faq, GuideText } from '@/components/help.tsx'
import { Head } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'
import { GUIDES } from '@/lib/guides.ts'

export default async function Page() {
  const { articles } = await load('/community/faq')
  return <><Head title="Help">How the team does each job, and the answers partners and customers see.</Head>
    <section><h2>{GUIDES.desk.name}</h2><GuideText guide={GUIDES.desk} /><p><a href="/download/guide/desk" download>Download this guide</a></p></section>
    <section><h2>Common questions</h2><Faq articles={articles} /></section></>
}
