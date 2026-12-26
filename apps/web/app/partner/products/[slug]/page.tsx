import Link from 'next/link'
import { Assistant } from '@/components/deal.tsx'
import { Estimate } from '@/components/estimate.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { About, Material, placesOf, Price } from '@/components/front.tsx'
import { amountOf, day, billing, CountrySelect, DealFacts, Head, Stars, Status, Terms } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

const LEAD: Record<string, string> = { shared: 'You and our team share the work', partner_led: 'You lead the sale', supplier_led: 'Our team leads the sale after your introduction' }
export default async function Product({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ sale?: string; payments?: string }> }) {
  const q = await searchParams, user = await me()
  const [{ product: p, agreement, options, content, courses, why }, assistant, path] = await Promise.all([load(`/partner/products/${encodeURIComponent((await params).slug)}`), load('/partner/assistant'), load('/partner/path')])
  const next = path.find((x: Row) => x.id === p.id)
  const sells = p.partnership_status === 'approved', apply = !p.partnership_status || p.partnership_status === 'invited' || p.partnership_status === 'rejected'
  return <>
    <Head title={p.name}>{p.summary}</Head>
    {p.availability !== 'active' && <p className="notice">{p.availability === 'discontinued' ? 'This product is discontinued. Your earlier referrals and earnings stay as they are.' : p.availability === 'paused' ? 'This product is paused. New links and referrals are not taken.' : 'This product is temporarily unavailable. Do not start new referrals for now.'}</p>}
    <div className="split">
      <div>
        {sells && !p.team_open && <p className="notice">Your team does not promote this product.</p>}
        {sells && next && next.step !== 'sell' && <p className="notice">{next.step === 'learn' ? <>Pass the training before you sell this product. <Link href={`/partner/training/${next.missing[0].id}`}>Start the course</Link></> : <>{next.step === 'owner' ? 'The owner of your organization has to sign the seller commitment.' : 'Sign the seller commitment before you sell this product.'} <Link href="/partner/training">Open Training</Link></>}</p>}
        <About p={p}>
          {options.length > 0 && <section><h2>Options</h2><ul className="notes">{options.map((o: Row) => <li key={o.id}><strong>{o.name}</strong>, {amountOf(o.unit_price_minor, p.currency)} {o.recurring ? billing(p.billing) : 'once'}{o.description && <p>{o.description}</p>}</li>)}</ul></section>}
          {(p.delivery_steps.length > 0 || p.delivery_days) && <section><h2>After the order</h2>{p.delivery_days && <p>Delivery usually takes about {p.delivery_days} {p.delivery_days === 1 ? 'day' : 'days'}.</p>}{p.delivery_steps.length > 0 && <ol className="notes">{p.delivery_steps.map((x: string) => <li key={x}>{x}</li>)}</ol>}</section>}
          <Open label="Report a problem with this product"><Form to={{ path: '/account/tickets', next: '/partner/support/:id' }} submit="Send report"><input type="hidden" name="kind" value="complaint" /><input type="hidden" name="subject" value={`Problem with ${p.name}`} /><Field label="What happened?" hint="Say which customer, if one is affected" wide><textarea name="body" rows={4} required /></Field></Form></Open>
          {user!.can.includes('money') && <Estimate product={p} sale={q.sale} payments={q.payments} />}
          {content.length > 0 && <section><h2>Sales material</h2><Material items={content} files="account/files" /></section>}</About>
        {p.availability !== 'active' || (sells && !p.team_open) ? null : sells ? (
          <section><h2>Register a lead</h2>
            <p><small>The first accepted registration of a customer is protected for you while you work on it. If someone may already be theirs, we check before we accept. Your own duplicate is refused.</small></p>
            <Form to={{ path: '/partner/leads', done: 'Lead registered. You will see the decision under Leads.' }} submit="Register lead">
              <input type="hidden" name="productId" value={p.id} />
              <Field label="Customer company"><input name="companyName" required /></Field>
              <Field label="Country"><CountrySelect /></Field>
              <Field label="Company website" hint="Helps us protect the lead for you"><input name="website" /></Field>
              <Field label="Registration number"><input name="regNo" /></Field>
              <Field label="Contact person"><input name="contactName" required /></Field>
              <Field label="Contact email"><input name="contactEmail" type="email" required /></Field>
              <Field label="Contact phone"><input name="contactPhone" type="tel" /></Field>
              <Field label={`Expected value in ${p.currency}`}><input name="expectedValue" inputMode="decimal" /></Field>
              <Field label="Industry"><input name="industry" /></Field>
              <Field label="Company size"><input name="companySize" placeholder="50 people" /></Field>
              <Field label="Likely to close on"><input name="expectedClose" type="date" /></Field>
              <Field label="Where you met"><input name="origin" /></Field>
              <Field label="What they need" wide><textarea name="requirement" rows={4} required /></Field>
              <fieldset className="field wide"><legend>The customer may be contacted by</legend>{[['email', 'Email'], ['phone', 'Phone'], ['whatsapp', 'WhatsApp']].map(([v, l]) => <label className="check" key={v}><input type="checkbox" name="channels:many" value={v} defaultChecked={v === 'email'} />{l}</label>)}</fieldset>
              <label className="check wide"><input type="checkbox" name="consent:bool" required /><span>The customer agreed that I share these details to discuss this product.</span></label>
            </Form></section>
        ) : why.length > 0 ? (
          <section><h2>You cannot sell this yet</h2><ul className="bullets">{why.map((w: string) => <li key={w}>{w}</li>)}</ul><p><Link href="/partner/support">Ask us about it</Link></p></section>
        ) : apply ? (
          <section><h2>{p.partnership_status === 'invited' ? 'You are invited to sell this' : 'Apply to sell this'}</h2>
            {p.partnership_status === 'rejected' && <p className="notice">Your last application was not accepted. You can apply again.</p>}
            <Form to={{ path: `/partner/products/${p.id}/apply`, done: 'Application sent' }} submit={p.partnership_status === 'invited' ? 'Accept invitation' : 'Send application'}>
              <input type="hidden" name="agreementVersion:int" value={agreement.version} />
              <Field label="Who would you sell it to?" wide><textarea name="pitch" rows={3} /></Field>
              <details className="open wide"><summary>Read the partner agreement</summary><div><p>{agreement.body}</p></div></details>
              <label className="check wide"><input type="checkbox" name="$agree" required /><span>I accept the partner agreement, version {agreement.version}.</span></label>
            </Form></section>) : <p><Status v={p.partnership_status} label={p.partnership_status === 'applied' ? 'Application sent. We will review it soon.' : undefined} /></p>}
      </div>
      <div>
        <section><h2>What you earn</h2><Terms components={p.components} currency={p.currency} /><p><small>Based on money received, before tax. These terms are fixed for each customer on the day you register the lead.</small></p>{(p.terms_change_on || p.price_changes_on) && <div className="notice">{p.price_changes_on && <p>From {day(p.price_changes_on)} the price is {amountOf(p.next_price_minor, p.currency)}.</p>}{p.terms_change_on && <><p>From {day(p.terms_change_on)} new referrals get these terms:</p><Terms components={p.next_components} currency={p.currency} /></>}</div>}</section>
        <DealFacts rows={[['Price', <Price key="p" p={p} />], ['Volume prices', p.volume_breaks.map((v: Row) => `${v.discountBps / 100}% off from ${v.fromQuantity}`).join(', ')], ['Your discount limit', p.max_discount_bps > 0 && `${p.max_discount_bps / 100}% without approval`], ['Rating', p.stars && <Stars v={p.stars} n={p.ratings} />], ['Category', p.category], ['Made for', p.industries.join(', ')], ['Company size', p.segments.join(', ')], ['Sold in', placesOf(p.countries)], ['Made by', p.brand_name], ['Who sells', LEAD[p.sales_control]], ['Competing products', p.allow_competing ? 'Allowed' : 'Not allowed while you sell this']].map(([k, v]) => [k, v || null] as [string, React.ReactNode])} />
        {courses.length > 0 && <section><h2>Training</h2><ul className="todo">{courses.map((c: Row) => <li key={c.id}><Link href={`/partner/training/${c.id}`}>{c.title}</Link>{c.passed ? <Status v="completed" label="Passed" /> : <small>{c.done} of {c.lessons} lessons read</small>}</li>)}</ul></section>}
        <section><h2>Something wrong with this product?</h2><Open label="Report a problem"><Form to={{ path: '/account/tickets', next: '/partner/support/:id' }} submit="Send report"><input type="hidden" name="kind" value="complaint" /><input type="hidden" name="productId" value={p.id} /><Field label="Subject" wide><input name="subject" required /></Field><Field label="What happened" wide><textarea name="body" rows={4} required /></Field></Form></Open></section>
        {sells && <section><h2>Your link</h2><p>Share a page for this product. People who ask through it become your customers.</p><Open label="Create a link"><Form to={{ path: '/partner/links', done: 'Link created. Find it under My customers.' }} submit="Create link"><input type="hidden" name="productId" value={p.id} /><Field label="Name for this link" wide><input name="campaign" required /></Field><Field label="Headline on the page" wide><input name="headline" /></Field></Form></Open></section>}
        {sells && <Assistant enabled={assistant.enabled} productId={p.id} />}
      </div>
    </div>
  </>
}
