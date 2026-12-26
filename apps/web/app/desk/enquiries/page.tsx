import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { countryName, day, Empty, Head, Older } from '@/components/ui.tsx'
import { active, Filters, nothing } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Enquiries({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams, page = Math.max(1, Number(params.page) || 1)
  const choices = [{ name: 'status', label: 'Who has it', options: [['waiting', 'Waiting for a partner'], ['assigned', 'With someone']] as Array<[string, string]> }], on = active(params, choices)
  const { enquiries, partners } = await load(`/desk/enquiries?${new URLSearchParams({ ...on, page: String(page) })}`)
  return <><Head title="Enquiries">People who asked about a product on the public pages, in their account, through a partner link or through a customer.</Head>
    <Filters path="/desk/enquiries" on={on} choices={choices} search="Company, contact, product or partner" />
    {enquiries.length === 0 ? <Empty>{nothing(on, '/desk/enquiries', 'No enquiries yet.')}</Empty> : <ul className="review">{enquiries.map((e: Row) => {
      const fit = partners.filter((p: Row) => p.product_id === e.product_id)
      return <li key={e.id}><div className="title"><h2>{e.company_name}</h2><small>{e.ref}, {e.product_name}, {countryName(e.country)}, {day(e.created_at)}</small></div>
        <p>{e.message}</p><p>{[e.contact_name, e.contact_email, e.contact_phone, e.website].filter(Boolean).join(', ')}{e.wants_demo && '. Wants a demo.'}{e.wants_quote && ' Wants a quote.'}</p>
        <p><small>{e.campaign ? `Came through ${e.partner_name}'s link "${e.campaign}"` : e.referred_by ? `Recommended by ${e.referred_by}` : 'Came from the public page'}</small></p>
        {e.conversation_id && <p><Link href={`/desk/messages/${e.conversation_id}`}>Open the conversation</Link></p>}
        {e.partner_name ? <p>With {e.partner_name}</p> : <><Form to={{ path: `/desk/enquiries/${e.id}/direct`, next: '/desk/:place' }} submit="Handle it ourselves" quiet />{fit.length === 0 ? <p><small>No partner sells this product yet.</small></p> : <Open label="Give to a partner"><Form to={{ path: `/desk/enquiries/${e.id}/partner`, done: 'The partner has it now' }} submit="Give to partner"><Field label="Partner"><select name="partnerOrgId">{fit.map((p: Row) => <option key={p.id} value={p.id}>{p.name}, {countryName(p.country)}{p.coverage.includes(e.country) || p.country === e.country ? ', covers this country' : ''}, {p.won} won</option>)}</select></Field></Form></Open>}</>}</li>
    })}</ul>}<Older path="/desk/enquiries" page={page} count={enquiries.length} keep={on} /></>
}
