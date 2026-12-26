import { sidesOf } from '@/components/brands.ts'
import { Field, Form } from '@/components/form.tsx'
import { Studio } from '@/components/studio.tsx'
import { Head, many } from '@/components/ui.tsx'
import { load, siteUrl } from '@/lib/api.ts'

export default async function Design({ params }: { params: Promise<{ id: string }> }) {
  const [{ design: d, brands }, { enabled }, site] = await Promise.all([load(`/partner/marketing/designs/${(await params).id}`), load('/partner/assistant'), siteUrl()])
  return <><Head crumbs={[['Posts and flyers', '/partner/marketing']]} title={d.campaign}>{`${d.product_name}. Through this link so far: ${many(d.visits, 'visit')}, ${d.enquiries} ${d.enquiries === 1 ? 'enquiry' : 'enquiries'}, ${many(d.won, 'sale')} won.${d.active ? '' : ' The link is paused under My customers.'}`}</Head>
    <Studio key={d.updated_at} {...sidesOf(brands)} link={`${site}/r/${d.code}`} piece={{ id: d.id, format: d.format, layout: d.layout, colour: d.colour, picture: d.picture_file_id ? `/download/partner/marketing/files/${d.picture_file_id}` : undefined, headline: d.headline, body: d.body, action: d.action, caption: d.caption, coBranded: d.co_branded, campaign: d.campaign }} />
    {enabled && <section><h2>Draft a caption</h2><Form to={{ path: '/partner/assistant' }} submit="Write a draft"><input type="hidden" name="purpose" value="caption" /><input type="hidden" name="productId" value={d.product_id} /><Field label="Language"><input name="language" placeholder="English" /></Field><Field label="What is the post about?" wide><textarea name="question" rows={2} /></Field></Form><p><small>Written by AI from the published product facts. Read it before you post it.</small></p></section>}</>
}
