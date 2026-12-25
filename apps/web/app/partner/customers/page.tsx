import Link from 'next/link'
import { headers } from 'next/headers'
import QRCode from 'qrcode'
import { Copy, Field, Form, Open, SheetInput } from '@/components/form.tsx'
import { PROSPECT, ProspectFields } from '@/components/prospect.tsx'
import { countryName, day, Empty, Head, Status, Table, many } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const COLUMNS = { name: ['name', 'company', 'company name'], country: ['country', 'country code'], website: ['website', 'site'], industry: ['industry'], size: ['size', 'company size'], city: ['city'], requirement: ['requirement', 'need', 'needs'], notes: ['notes', 'note'], origin: ['origin', 'source'] }
export default async function Customers() {
  const [{ prospects, links, products, team }, h] = await Promise.all([load('/partner/prospects'), headers()])
  const site = process.env.APP_URL?.replace(/\/$/, '') ?? `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`
  const codes = await Promise.all(links.map((l: Row) => QRCode.toString(`${site}/r/${l.code}`, { type: 'svg', margin: 0, color: { dark: '#211a1a', light: '#0000' } })))
  return <><Head title="My customers">Businesses you know. Nobody else sees this list.</Head>
    <Table cols={['Company', 'Interested in', 'Status', 'People', 'Added']} empty="Add the first business you want to help." rows={prospects.map((p: Row) => [<><Link href={`/partner/customers/${p.id}`}>{p.name}</Link><small>{[countryName(p.country), p.industry, p.enquiry_ref && `asked through your link, ${p.enquiry_ref}`].filter(Boolean).join(', ')}</small></>, p.product_name ?? '', <Status key="s" v={p.status} label={PROSPECT.find(([k]) => k === p.status)?.[1]} />, p.contacts, day(p.created_at)])} />
    <div className="moves"><Open label="Add a customer"><Form to={{ path: '/partner/prospects', done: 'Added' }} submit="Add customer"><ProspectFields products={products} team={team} /></Form></Open>
      <Open label="Bring a list"><Form to={{ path: '/partner/prospects/import', done: 'List added. Businesses you already had were skipped.' }} submit="Add list"><Field label="Spreadsheet saved as CSV" hint="First line: name, country (two letters), then website, industry, size, city, requirement, notes" wide><SheetInput columns={COLUMNS} /></Field></Form></Open></div>
    <section><h2>Your links</h2><p>Share a link or a code. Everyone who asks through it becomes your customer here.</p>
      {links.length === 0 ? <Empty>No links yet.</Empty> : <ul className="review">{links.map((l: Row, i: number) => <li key={l.id}><div className="title"><h3>{l.campaign}</h3><Status v={l.active ? 'active' : 'paused'} /><small>{l.product_name}</small></div>
        <p><a href={`/r/${l.code}`}>{site.replace(/^https?:\/\//, '')}/r/{l.code}</a> <Copy text={`/r/${l.code}`} label="Copy link" /></p><p>{many(l.visits, 'visit')}, {l.enquiries} {l.enquiries === 1 ? 'enquiry' : 'enquiries'}, {many(l.leads, 'lead')}, {l.won} won</p>
        <div className="moves"><Open label="Show the code"><div className="qr" role="img" aria-label={`Code for ${l.campaign}`} dangerouslySetInnerHTML={{ __html: codes[i]! }} /></Open><Form to={{ method: 'PUT', path: `/partner/links/${l.id}`, done: 'Saved' }} submit={l.active ? 'Pause link' : 'Start again'} quiet><input type="hidden" name="active:bool" value={String(!l.active)} /></Form></div></li>)}</ul>}
      {products.length === 0 ? <p><Link href="/partner/products">Choose a product to sell</Link> to create a link.</p> : <Open label="Create a link"><Form to={{ path: '/partner/links', done: 'Link created' }} submit="Create link"><Field label="Product"><select name="productId">{products.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Name for this link" hint="For example spring event"><input name="campaign" required /></Field><Field label="Headline on the page" wide><input name="headline" /></Field><Field label="Your message on the page" wide><textarea name="message" rows={2} /></Field></Form></Open>}</section></>
}
