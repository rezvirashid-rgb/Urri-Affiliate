import { Suggestions } from './suggest.tsx'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Book } from '@/components/booking.tsx'
import type { Bookable } from '@/components/clock.tsx'
import { homeOf, me, PLATFORM, type Row } from '@/lib/api.ts'
import { Field, Form } from './form.tsx'
import { amountOf, billing, CountrySelect, countryName, Empty, Stars, Status } from './ui.tsx'

/** The outside of the book: what visitors and customers see. */
export async function Front({ children, cover, plain }: { children: ReactNode; cover?: ReactNode; plain?: boolean }) {
  const user = plain ? null : await me()
  return <div className="front">
    <div className={cover ? 'cover' : 'cover slim'}><header>{plain ? <strong className="brand">{PLATFORM}</strong> : <Link href="/" className="brand">{PLATFORM}</Link>}
      {!plain && <nav><Link href="/#products">Products</Link><Link href="/sell">Sell with us</Link><Link href="/help">Help</Link>{user ? <Link href={homeOf(user.kind)}>Your account</Link> : <><Link href="/login">Sign in</Link><Link href="/register">Create account</Link></>}</nav>}</header>{cover}</div>
    <main className="inside">{children}</main>
  </div>
}
export function How({ list }: { list: Array<[string, string]> }) { return <ol className="notes">{list.map(([title, text]) => <li key={title}><strong>{title}</strong><p>{text}</p></li>)}</ol> }
export function Entry({ title, cover, children }: { title: string; cover?: ReactNode; children: ReactNode }) {
  return <div className="entry"><div className="cover"><Link href="/" className="brand">{PLATFORM}</Link>{cover}</div><main><h1>{title}</h1>{children}</main></div>
}

export const TYPES: Array<[string, string]> = [['saas', 'Online software'], ['software', 'Installed software'], ['hardware', 'Hardware'], ['goods', 'Physical goods'], ['service', 'Service'], ['training', 'Training']]
const AVAILABLE: Record<string, string> = { active: 'Active', unavailable: 'Temporarily unavailable', paused: 'Paused', discontinued: 'Discontinued' }
const SHOW: Record<string, string> = { favourites: 'My favourites', selling: 'Products I sell', open: 'Products I could apply for' }
export function Filters({ q, categories, industries, products, partner }: { q: Record<string, string | undefined>; categories?: string[]; industries: string[]; products?: boolean; partner?: boolean }) {
  const on = Object.entries(q).filter((e): e is [string, string] => !!e[1] && e[0] !== 'sort')
  const without = (key: string) => `?${new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1] && e[0] !== key))}`
  return <div className="filter-bar"><form className="filters" role="search">
    {products && <label>Search<input name="q" type="search" defaultValue={q.q} /></label>}
    {categories && <label>Category<select name="category" defaultValue={q.category ?? ''}><option value="">All</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></label>}
    {products && <label>Type<select name="type" defaultValue={q.type ?? ''}><option value="">All</option>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
    <label>Industry<select name="industry" defaultValue={q.industry ?? ''}><option value="">All</option>{industries.map((c) => <option key={c}>{c}</option>)}</select></label>
    <label>Country<CountrySelect any="All" value={q.country} /></label>
    {products && <label>Order<select name="sort" defaultValue={q.sort ?? 'featured'}><option value="featured">Featured first</option><option value="rating">Best rated</option><option value="name">Name</option></select></label>}
    {partner && <>
      <label>Commission at least, %<input name="rate" type="number" min={1} max={100} defaultValue={q.rate} /></label>
      <label>Price up to<input name="price" type="number" min={1} defaultValue={q.price} /></label>
      <label>Availability<select name="availability" defaultValue={q.availability ?? ''}><option value="">All</option>{Object.entries(AVAILABLE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>Show<select name="show" defaultValue={q.show ?? ''}><option value="">Everything</option>{Object.entries(SHOW).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label></>}
    <button className="button quiet">Show</button></form>
    {on.length > 0 && <ul className="chips" aria-label="Filters in use">{on.map(([k, v]) => <li key={k}><Link href={without(k)} aria-label={`Remove filter ${v}`}>{k === 'country' ? countryName(v) : k === 'type' ? TYPES.find((t) => t[0] === v)?.[1] ?? v : k === 'rate' ? `${v}% or more` : k === 'price' ? `Up to ${v}` : k === 'availability' ? AVAILABLE[v] ?? v : k === 'show' ? SHOW[v] ?? v : v} ✕</Link></li>)}<li><Link href="?">Clear all</Link></li></ul>}
  </div>
}

export const priceOf = (p: Row) => (p.price_on_request ? 'Price on request' : `${amountOf(p.price_minor, p.currency)} ${billing(p.billing)}`)
export function Price({ p }: { p: Row }) { return p.price_on_request ? <span className="price">On request</span> : <><span className="price">{amountOf(p.price_minor, p.currency)}</span> <small>{billing(p.billing)}</small></> }
/** `href` says where each product opens, so visitors and partners share one list. */
export function Shelf({ products, href, empty, middle, note }: { products: Row[]; href: (p: Row) => string; empty: string; middle?: (p: Row) => ReactNode; note?: (p: Row) => ReactNode }) {
  if (products.length === 0) return <Empty>{empty}</Empty>
  return <ul className="shelf">{products.map((p) => <li key={p.id ?? p.slug}>
    <div><h3><Link href={href(p)}>{p.name}</Link></h3><p>{p.summary}</p><small>{[p.category, p.brand_name && `by ${p.brand_name}`].filter(Boolean).join(', ')} {p.featured && <Status v="featured" label="Featured" />}</small></div>
    <div>{middle ? middle(p) : <Stars v={p.stars} n={p.ratings} />}</div><div><Price p={p} />{note?.(p)}</div></li>)}</ul>
}

const KIND: Record<string, string> = { deck: 'Presentation', use_case: 'Use case', success_story: 'Success story', pricing_guide: 'Price guide', objection: 'Answer to an objection', faq: 'Question', script: 'Call script', email: 'Email text', social: 'Social post' }
export const kindName = (k: string) => KIND[k] ?? k.charAt(0).toUpperCase() + k.slice(1)
export function Material({ items, files }: { items: Row[]; files: string }) {
  return <ul className="notes">{items.map((c) => <li key={c.id}><strong>{c.title}</strong> <small>{kindName(c.kind)}{c.industry ? `, for ${c.industry}` : ''}</small>{c.body && <p className="pre">{c.body}</p>}
    {(c.link || c.file_id) && <p>{c.link && <a href={c.link} target="_blank" rel="noreferrer">Open link</a>}{c.link && c.file_id && ', '}{c.file_id && <a href={`/download/${files}/${c.file_id}`}>Download file</a>}</p>}</li>)}</ul>
}

/** What a buyer needs to know. The same facts for visitors, customers and partners. */
export function About({ p, children }: { p: Row; children?: ReactNode }) {
  const d = p.details ?? {}
  return <>
    {p.image_file_id && <img className="photo" src={`/download/public/files/${p.image_file_id}`} alt={p.name} />}
    <p className="pre">{p.description}</p>
    {d.problems && <section><h2>What it solves</h2><p className="pre">{d.problems}</p></section>}
    {d.features?.length > 0 && <section><h2>What it does</h2><ul className="bullets">{d.features.map((f: string) => <li key={f}>{f}</li>)}</ul></section>}
    {d.alternatives && <section><h2>How it compares</h2><p className="pre">{d.alternatives}</p></section>}
    {d.requirements && <section><h2>What you need first</h2><p className="pre">{d.requirements}</p></section>}
    {d.support && <section><h2>Support</h2><p className="pre">{d.support}</p></section>}{children}</>
}
export const placesOf = (list: string[]) => (list?.length ? list.map(countryName).join(', ') : 'Worldwide')

const Wants = () => <><label className="check wide"><input type="checkbox" name="wantsDemo:bool" /><span>I would like a demo.</span></label><label className="check wide"><input type="checkbox" name="wantsQuote:bool" /><span>I would like a quote.</span></label></>
/** A signed-in customer only says what they need. We know the rest. */
export function Ask({ products, chosen, next }: { products: Row[]; chosen?: string; next?: string }) {
  return <Form to={{ path: '/my/enquiries', next, done: 'Thank you. You will find our answer in your account (:ref).' }} submit="Send">
    {products.length === 1 ? <input type="hidden" name="product" value={products[0]!.slug} /> : <Field label="Product" wide><select name="product" defaultValue={chosen}>{products.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}</select></Field>}
    <Field label="What do you need?" wide><textarea name="message" rows={4} required /></Field><Suggestions field="message" who="customer" /><Wants />
    <label className="check wide"><input type="checkbox" name="consent:bool" required /><span>You may contact me about this product.</span></label></Form>
}

/** A visitor picks a time and says who they are. */
export function BookNow({ product, kinds, code, signedIn }: { product: Row; kinds: Bookable[]; code?: string; signedIn?: boolean }) {
  return <Book label="See the free times" path={signedIn ? '/my/bookings' : '/public/bookings'} kinds={kinds} next={signedIn ? '/my' : '/meet/:key'}><input type="hidden" name="product" value={product.slug} />
    {!signedIn && <>{code && <input type="hidden" name="code" value={code} />}<Field label="Company"><input name="companyName" autoComplete="organization" required /></Field><Field label="Country"><CountrySelect /></Field><Field label="Your name"><input name="contactName" autoComplete="name" required /></Field><Field label="Your email"><input name="contactEmail" type="email" autoComplete="email" required /></Field>
      <label className="check wide"><input type="checkbox" name="consent:bool" required /><span>You may contact me about this product.</span></label></>}</Book>
}

export function Enquire({ path, products, code, submit = 'Send enquiry', done = 'Thank you. We received your enquiry (:ref) and will contact you.' }: { path: string; products: Row[]; code?: string; submit?: string; done?: string }) {
  return <Form to={{ path, done }} submit={submit}>
    {code && <input type="hidden" name="code" value={code} />}
    {products.length === 1 ? <input type="hidden" name="product" value={products[0]!.slug} /> : <Field label="Product" wide><select name="product">{products.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}</select></Field>}
    <Field label="Company"><input name="companyName" autoComplete="organization" required /></Field>
    <Field label="Country"><CountrySelect /></Field>
    <Field label="Contact person"><input name="contactName" autoComplete="name" required /></Field>
    <Field label="Email"><input name="contactEmail" type="email" autoComplete="email" required /></Field>
    <Field label="Phone"><input name="contactPhone" type="tel" autoComplete="tel" /></Field>
    <Field label="Website"><input name="website" /></Field>
    <Field label="What do you need?" wide><textarea name="message" rows={4} required /></Field>
    {path === '/public/enquiries' && !code && <Field label="Referral code" hint="If someone gave you one"><input name="referralCode" autoCapitalize="characters" /></Field>}
    <Wants />
    <label className="check wide"><input type="checkbox" name="consent:bool" required /><span>{code || path === '/public/enquiries' ? 'You may contact me about this product.' : 'This person agreed that you may contact them about this product.'}</span></label></Form>
}
