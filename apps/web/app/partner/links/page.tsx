import Link from 'next/link'
import QRCode from 'qrcode'
import { Copy, Field, Form, Open } from '@/components/form.tsx'
import { day, Empty, Head, many, Status, Table } from '@/components/ui.tsx'
import { load, me, type Row, siteUrl } from '@/lib/api.ts'

const STATE: Record<string, string> = { active: 'Active', paused: 'Paused', expired: 'Expired', unavailable: 'Product not available' }
export default async function Links() {
  const [{ links, codes, products }, site, user] = await Promise.all([load('/partner/links'), siteUrl(), me()])
  const may = user!.can.includes('leads')
  const squares = await Promise.all(links.map((l: Row) => QRCode.toString(`${site}/r/${l.code}`, { type: 'svg', margin: 0, color: { dark: '#1a1a2e', light: '#0000' } })))
  const organization = user!.accountType === 'organization'
  return <><Head title="Links and codes">Share a link, or give a customer your code to type. Everyone who asks through them becomes your customer here.</Head>
    <section><h2>Referral codes</h2>
      <Table cols={['Code', 'Belongs to', { label: 'Enquiries', num: true }, { label: 'Referrals', num: true }]} empty="No code yet." keys={codes.map((c: Row) => c.code)} rows={codes.map((c: Row) => [<><code>{c.code}</code> <Copy text={c.code} /></>, c.user_id ? `${c.owner}${c.mine ? ' (you)' : ''}` : organization ? 'Your organization' : 'Your business', c.enquiries, c.user_id ? c.referrals : ''])} />
      <p><small>One referral has one code. A link the customer came through counts first; a code they type counts when there was no link.</small></p></section>
    <section><h2>Your links</h2><p>A link counts for 90 days after the customer's last visit on the same browser. If they clear their cookies, ask them to open the link again.</p>
      {links.length === 0 ? <Empty>No links yet.</Empty> : <ul className="review">{links.map((l: Row, i: number) => <li key={l.id}>
        <div className="title"><h3>{l.campaign}</h3><Status v={l.state === 'active' ? 'active' : l.state} label={STATE[l.state]} /><small>{[l.product_name, l.channel, organization && l.owner].filter(Boolean).join(', ')}</small></div>
        <p><a href={`/r/${l.code}`}>{site.replace(/^https?:\/\//, '')}/r/{l.code}</a> <Copy text={`/r/${l.code}`} label="Copy link" /></p>
        {l.state === 'active' && <p className="share"><span>Share on</span> <a href={`https://wa.me/?text=${encodeURIComponent(`${site}/r/${l.code}`)}`} target="_blank" rel="noreferrer">WhatsApp</a> <a href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(`${site}/r/${l.code}`)}`} target="_blank" rel="noreferrer">Facebook</a> <a href={`mailto:?subject=${encodeURIComponent(l.product_name)}&body=${encodeURIComponent(`${site}/r/${l.code}`)}`}>Email</a></p>}
        <p>{many(l.visits, 'visit')}, {l.enquiries} {l.enquiries === 1 ? 'enquiry' : 'enquiries'}, {many(l.leads, 'lead')}, {l.won} won</p>
        {l.late_visits > 0 && <p><small>{many(l.late_visits, 'visit')} after it stopped working. These are not credited to you.</small></p>}
        {l.ends_on && <p><small>{l.state === 'expired' ? 'Ended' : 'Ends'} on {day(l.ends_on)}. Visitors after that are told the link has ended.</small></p>}
        <div className="moves"><Open label="Show the code"><div className="qr" role="img" aria-label={`Code for ${l.campaign}`} dangerouslySetInnerHTML={{ __html: squares[i]! }} /></Open>
          {may && <Form to={{ method: 'PUT', path: `/partner/links/${l.id}`, done: 'Saved' }} submit={l.active ? 'Pause link' : 'Start again'} quiet><input type="hidden" name="active:bool" value={String(!l.active)} /></Form>}</div></li>)}</ul>}
      {may && (products.length === 0 ? <p><Link href="/partner/products">Choose a product to sell</Link> to create a link.</p> : <Open label="Create a link">
        <Form to={{ path: '/partner/links', done: 'Link created' }} submit="Create link">
          <Field label="Product"><select name="productId">{products.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Name for this link" hint="For example spring event"><input name="campaign" required /></Field>
          <Field label="Where you will share it" hint="Each link counts its own results"><select name="channel" defaultValue=""><option value="">Not given</option>{['Social media', 'Email', 'Website', 'Event', 'Messaging app', 'Printed material'].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Last day it works" hint="Leave empty for no end"><input name="endsOn" type="date" /></Field>
          <Field label="Headline on the page" wide><input name="headline" /></Field>
          <Field label="Your message on the page" wide><textarea name="message" rows={2} /></Field></Form></Open>)}</section></>
}
