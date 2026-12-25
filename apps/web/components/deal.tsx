import { invoiceTotals } from '@app/domain'
import Link from 'next/link'
import type { ReactNode } from 'react'
import type { Row } from '@/lib/api.ts'
import { Field, Form, Open, Repeat } from './form.tsx'
import { AddTask, amountOf, billing, Choices, day, Empty, label, moment, Money, Stars, Status, Table, Todo } from './ui.tsx'

type Side = 'partner' | 'supplier' | 'platform'
export const when = (d: Row) => (d.starts_at ? `${moment(d.starts_at)} UTC, ${d.minutes} minutes` : d.preferred_times ? `Suggested: ${d.preferred_times}` : 'No time yet')
export const MODES: Array<[string, string]> = [['online', 'Online'], ['in_person', 'In person']]
const lines = (rows: Array<[string, ReactNode]>) => rows.filter(([, v]) => v).map(([k, v]) => <p key={k}><strong>{k}:</strong> {v}</p>)

/** One demo with everything its viewer may do next. */
export function Demo({ d, side, act, team = [], hidden, children }: { d: Row; side: Side; act: boolean; team?: Row[]; hidden?: boolean; children?: ReactNode }) {
  const base = `/work/demos/${d.id}`, open = ['requested', 'scheduled', 'confirmed'].includes(d.status), set = d.status === 'scheduled' || d.status === 'confirmed'
  const past = d.starts_at && new Date(d.starts_at) < new Date(), noLink = hidden && side === 'supplier'
  return <li><div className="title"><h3>{d.ref}</h3><Status v={d.status} label={d.status === 'confirmed' ? 'Confirmed with the customer' : undefined} /><small>{d.mode === 'online' ? 'Online' : 'In person'}, {when(d)}</small></div>
    {children}
    {lines([['Who attends', d.attendees], ['Show', d.focus], ['Presenter', d.presenter], ['Place', d.place], ['Meeting link', d.meeting_link && <a href={d.meeting_link} rel="noreferrer">{d.meeting_link}</a>], ['Result', d.outcome], ['Attended', d.attended], ['Open questions', d.questions], ['Next step', d.next_step], ['Recording', d.recording_link && <a href={d.recording_link} rel="noreferrer">Watch</a>], ['Customer rating', d.rating && <Stars v={d.rating} />], ['Customer comment', d.feedback]])}
    {d.starts_at && open && <p><a href={`/download/${base.slice(1)}/calendar`}>Add to calendar</a></p>}
    {act && open && <div className="moves">
      {side !== 'partner' && <Open label={set ? 'Move or edit' : 'Set the time'}><Form to={{ path: `${base}/schedule`, done: 'Time saved' }} submit="Save time">
        <Field label="Start (UTC)"><input name="startsAt:utc" type="datetime-local" defaultValue={d.starts_at?.slice(0, 16)} required /></Field>
        <Field label="Minutes"><input name="minutes:int" type="number" min={10} max={480} defaultValue={d.minutes ?? 45} required /></Field>
        {noLink ? <p className="wide"><small>The platform adds the link or place, so your company stays private.</small></p> : d.mode === 'online' ? <Field label="Meeting link" wide><input name="meetingLink" type="url" placeholder="https://" defaultValue={d.meeting_link ?? ''} /></Field> : <Field label="Place" wide><input name="place" defaultValue={d.place ?? ''} /></Field>}
        {team.length > 0 && <Field label="Presenter"><select name="presenterId" defaultValue={d.presenter_id ?? ''}><option value="">Not chosen</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}</Form></Open>}
      {d.status === 'scheduled' && <Form to={{ path: `${base}/confirm`, done: 'Confirmed. The customer receives the details by email.' }} submit="Confirm with the customer" quiet />}
      {set && past && <Open label="Record the result"><Form to={{ path: `${base}/complete`, done: 'Result saved' }} submit="Save result">
        <Field label="Who came" wide><input name="attended" required /></Field><Field label="How it went" wide><textarea name="outcome" rows={3} required /></Field>
        <Field label="Open questions" wide><textarea name="questions" rows={2} /></Field><Field label="Next step"><input name="nextStep" /></Field><Field label="Recording link"><input name="recordingLink" type="url" placeholder="https://" /></Field></Form></Open>}
      <Open label={past ? 'It did not happen' : 'Cancel'}><Form to={{ path: `${base}/close`, done: 'Saved' }} submit="Save" danger><Field label="What happened"><select name="status">{past && <option value="no_show">Customer did not come</option>}<option value="cancelled">Cancelled</option></select></Field><Field label="Reason" wide><input name="reason" required /></Field></Form></Open></div>}</li>
}
export function Demos({ deal, demos, side, act, slots = [], team }: { deal: Row; demos: Row[]; side: Side; act: boolean; slots?: Row[]; team?: Row[] }) {
  const closed = deal.stage_type === 'won' || deal.stage_type === 'lost'
  return <section><h2>Demos</h2>{demos.length === 0 ? <Empty>No demo yet.</Empty> : <ul className="review">{demos.map((d) => <Demo key={d.id} d={d} side={side} act={act} team={team} hidden={deal.brand_mode === 'platform'} />)}</ul>}
    {act && !closed && <Open label="Request a demo"><Form to={{ path: `/work/deals/${deal.id}/demos`, done: 'Demo requested' }} submit="Request demo">
      {slots.length > 0 && <Field label="Free time" wide><select name="slotId"><option value="">None of these, I suggest a time</option>{slots.map((s) => <option key={s.id} value={s.id}>{when(s)}, {s.mode === 'online' ? 'online' : 'in person'}</option>)}</select></Field>}
      <Field label="How"><select name="mode"><Choices from={MODES} /></select></Field>
      <Field label="Suggested times" hint="Needed if you did not pick a free time"><input name="preferredTimes" placeholder="Tuesday or Wednesday morning, London time" /></Field>
      <Field label="Who attends" hint="Names and roles only" wide><input name="attendees" required /></Field>
      <Field label="What should we show?" wide><textarea name="focus" rows={2} required /></Field></Form></Open>}</section>
}

const REASON = 'Being checked by the platform'
export function Quotes({ deal, quotes, side, act, offer, options = [] }: { deal: Row; quotes: Row[]; side: Side; act: boolean; offer?: Row | null; options?: Row[] }) {
  const closed = deal.stage_type === 'won' || deal.stage_type === 'lost', desk = side === 'platform'
  const may = act && !closed && offer && (desk || (side === 'partner' ? deal.sales_control !== 'supplier_led' : offer.pricing_model === 'share' && deal.sales_control !== 'partner_led'))
  return <section><h2>Quotes</h2>{quotes.length === 0 ? <Empty>No quote yet.</Empty> : <ul className="review">{quotes.map((q) => <li key={q.id}>
    <div className="title"><h3>{q.ref}</h3><Status v={q.status} label={{ approved: 'Ready to send', viewed: 'Opened by the customer', waiting_approval: desk ? 'Needs your decision' : REASON }[q.status as string]} /><small>Version {q.version}, valid until {day(q.valid_until)}</small></div>
    <p>{q.lines.map((l: Row) => `${l.quantity} × ${l.name}`).join(', ')}</p>
    {q.base_minor && <p><span className="price">{amountOf(q.base_minor, q.currency)}</span> before tax{q.discount_bps ? `, ${q.discount_bps / 100}% off` : ''}{q.recurring_base_minor && q.recurring_base_minor !== '0' && q.recurring_base_minor !== q.base_minor ? `, then ${amountOf(q.recurring_base_minor, q.currency)} ${billing(offer?.billing ?? '')}` : ''}</p>}
    {desk && q.approval_reasons?.length > 0 && <p><strong>Check:</strong> {q.approval_reasons.join(', ')}</p>}
    {lines([['Note from the platform', q.decision_note], ['Customer declined', q.decline_reason], ['Accepted by', q.accepted_name && `${q.accepted_name}, ${day(q.accepted_at)}`]])}
    {act && desk && q.status === 'waiting_approval' && <QuoteDecision q={q} />}
    {act && (q.status === 'approved' || ((q.status === 'sent' || q.status === 'viewed') && desk)) && <Form to={{ path: `/work/quotes/${q.id}/send`, done: 'Sent to the customer' }} submit={q.status === 'approved' ? 'Send to the customer' : 'Send again'} quiet={q.status !== 'approved'} />}</li>)}</ul>}
    {may && <Open label="Prepare a quote"><Form to={{ path: `/work/deals/${deal.id}/quotes`, done: 'Quote is ready. Send it to the customer above.' }} submit="Save quote">
      <Field label="Quantity" hint={offer.price_minor ? `${amountOf(offer.price_minor, offer.currency)} ${billing(offer.billing)} each` : undefined}><input name="quantity:int" type="number" min={1} defaultValue={1} required /></Field>
      <Field label="Discount, %" hint={desk ? undefined : `Up to ${(offer.max_discount_bps ?? 0) / 100}% without approval`}><input name="discountBps:percent" inputMode="decimal" /></Field>
      {offer.volume_breaks?.length > 0 && <p className="wide"><small>Volume prices apply on their own: {offer.volume_breaks.map((v: Row) => `${v.discountBps / 100}% off from ${v.fromQuantity}`).join(', ')}.</small></p>}
      {options.map((o, i) => <div key={o.id} className="field"><input type="hidden" name={`options.${i}.id:if`} value={o.id} /><label><span>{o.name}, how many?</span><input name={`options.${i}.quantity:int`} type="number" min={1} /></label><small>{amountOf(o.unit_price_minor, offer.currency)}{o.recurring ? ` ${billing(offer.billing)}` : ', once'}. {o.description}</small></div>)}
      <Field label="What is included" wide><textarea name="scope" rows={3} required /></Field><Field label="Terms" hint="For example start date and payment time" wide><textarea name="terms" rows={2} required /></Field>
      <Field label="Valid for days"><input name="validDays:int" type="number" min={1} max={180} defaultValue={30} required /></Field>
      {desk && <><Field label={`Special price in ${offer.currency}`} hint="Leave empty to use the list price"><input name="unitPrice" inputMode="decimal" /></Field><Field label="Tax rate, %" hint="Leave empty to use the rate for the country"><input name="taxBps:percent" inputMode="decimal" /></Field>
        <Repeat add="Add another line" start={0} rows={[0, 1, 2, 3, 4].map((n) => <fieldset key={n} className="field wide"><legend>Extra line {n + 1}</legend><div className="form"><Field label="Name"><input name={`custom.${n}.name`} /></Field><Field label="How many"><input name={`custom.${n}.quantity:if`} type="number" min={1} defaultValue={1} /></Field><Field label="Price each"><input name={`custom.${n}.unitPrice`} inputMode="decimal" /></Field>{offer.pricing_model === 'net' && <Field label="Company receives"><input name={`custom.${n}.unitNet`} inputMode="decimal" /></Field>}{offer.billing !== 'one_time' && <label className="check"><input type="checkbox" name={`custom.${n}.recurring:bool`} />Repeats</label>}</div></fieldset>)} />
        <Field label="Reason to go below the minimum margin" wide><input name="overrideReason" /></Field></>}</Form></Open>}
    {!may && act && !closed && <p><small>{side === 'partner' ? 'The product team prepares quotes for this deal.' : 'The platform or the partner prepares quotes for this deal.'}</small></p>}</section>
}
export function QuoteDecision({ q }: { q: Row }) {
  const tax = q.tax_bps ?? q.usual_tax_bps, low = q.approval_reasons.some((r: string) => r.includes('margin'))
  return <div className="moves"><Open label="Approve"><Form to={{ path: `/desk/quotes/${q.id}/decision`, done: 'Approved' }} submit="Approve quote"><input type="hidden" name="status" value="approved" />
    <Field label="Tax rate, %"><input name="taxBps:percent" inputMode="decimal" defaultValue={tax === null || tax === undefined ? '' : tax / 100} required /></Field><Field label={low ? 'Reason to accept this low margin' : 'Note'} hint={low ? 'Finance or admin only' : undefined}><input name="note" required={low} /></Field></Form></Open>
    <Open label="Reject"><Form to={{ path: `/desk/quotes/${q.id}/decision`, done: 'Rejected' }} submit="Reject quote" danger><input type="hidden" name="status" value="rejected" /><Field label="What should change" wide><input name="note" required /></Field></Form></Open></div>
}

export const PURPOSES: Array<[string, string]> = [['requirement', 'Requirement'], ['proposal', 'Proposal'], ['contract', 'Contract'], ['purchase_order', 'Purchase order'], ['nda', 'Confidentiality agreement'], ['other', 'Other']]
const SEEN: Record<string, string> = { partner: 'Partner', supplier: 'Company', customer: 'Customer' }
export function Files({ deal, files, side, act }: { deal: Row; files: Row[]; side: Side; act: boolean }) {
  const from = side === 'platform' ? 'desk' : 'account'
  return <section><h2>Documents</h2><Table cols={['Document', 'Type', 'Status']} empty="No documents yet." rows={files.map((f) => [<><a href={`/download/${from}/files/${f.id}`}>{f.label}</a><small>{day(f.created_at)}{f.org_name ? `, ${f.org_name}` : f.mine ? ', from your team' : ''}</small></>, PURPOSES.find(([v]) => v === f.purpose)?.[1] ?? label(f.purpose), <Status key="s" v={f.status} label={f.status === 'delivered' ? 'Shared' : f.status === 'held' ? REASON : undefined} />])} />
    {act && <Open label="Add a document"><Form to={{ path: `/work/deals/${deal.id}/files`, done: 'Document added' }} submit="Add document"><Field label="File" hint="PDF, Office, text or picture, up to 10 MB" wide><input type="file" name="_:file" required /></Field><Field label="Type"><select name="purpose"><Choices from={PURPOSES} /></select></Field>
      <fieldset className="field wide"><legend>Who may see it</legend>{Object.entries(SEEN).filter(([k]) => k !== side).map(([k, l]) => <label className="check" key={k}><input type="checkbox" name="visibleTo:many" value={k} />{side === 'partner' && k === 'supplier' ? 'Product team' : l}</label>)}</fieldset>{deal.brand_mode === 'platform' && side !== 'platform' && <p className="wide"><small>We check shared files before they are delivered.</small></p>}</Form></Open>}</section>
}

export function Private({ comments, path, act }: { comments: Row[]; path: string; act: boolean }) {
  return <section><h2>Notes for your team only</h2>{comments.length > 0 && <ul className="notes">{comments.map((c) => <li key={c.id}><p className="pre">{c.body}</p><small>{c.author}, {moment(c.created_at)}</small></li>)}</ul>}
    {act && <Open label="Add a note"><Form to={{ path, done: 'Saved' }} submit="Save note"><Field label="Note" hint="Write @ and a colleague's full name to tell them" wide><textarea name="body" rows={2} required /></Field></Form></Open>}</section>
}
export function DealTasks({ tasks, team, dealId, side, base }: { tasks: Row[]; team: Row[]; dealId: string; side: Side; base: string }) {
  const path = side === 'platform' ? '/desk/tasks' : '/account/tasks'
  return <section><h2>To do on this deal</h2><Todo tasks={tasks} base={path} hrefOf={() => `${base}/deals/${dealId}`} /><AddTask path={path} team={team}><input type="hidden" name="dealId" value={dealId} /></AddTask></section>
}
export function People({ deal, team, side }: { deal: Row; team: Row[]; side: 'partner' | 'supplier' }) {
  if (team.length < 2) return null
  const pick = (name: string, now?: string | null) => <select name={name} defaultValue={now ?? ''}><option value="">Not chosen</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
  return <Open label="Change who works on this"><Form to={{ method: 'PUT', path: `/work/deals/${deal.id}/people`, done: 'Saved' }} submit="Save people"><Field label={side === 'partner' ? 'Salesperson' : 'Sales person'}>{pick('ownerId', side === 'partner' ? deal.partner_user_id : deal.supplier_rep_id)}</Field>{side === 'supplier' && <Field label="Technical person">{pick('technicalId', deal.supplier_tech_id)}</Field>}</Form></Open>
}

/** Email, phone and WhatsApp open in the person's own app, and only where the customer allowed it. */
export function Reach({ email, phone, consents }: { email?: string | null; phone?: string | null; consents: Row[] }) {
  const ok = (c: string) => consents.find((x) => x.channel === c)?.allowed as boolean | undefined
  const ways = ([['email', 'Write an email', email && `mailto:${email}`], ['phone', 'Call', phone && `tel:${phone.replace(/[^\d+]/g, '')}`], ['whatsapp', 'Open WhatsApp', phone && `https://wa.me/${phone.replace(/\D/g, '')}`]] as const).filter(([, , href]) => href)
  return <><p className="moves">{ways.filter(([c]) => ok(c)).map(([c, l, href]) => <a key={c} href={href!} rel="noreferrer">{l}</a>)}</p>
    {ways.some(([c]) => ok(c) === false) && <p><small>The customer asked not to be contacted by {ways.filter(([c]) => ok(c) === false).map(([c]) => (c === 'whatsapp' ? 'WhatsApp' : c)).join(' or ')}.</small></p>}</>
}

const ASK: Array<[string, string]> = [['email', 'Write an email'], ['answer', 'Answer a product question'], ['objection', 'Answer an objection'], ['proposal', 'Draft a proposal'], ['next_step', 'Suggest the next step'], ['summary', 'Summarize this deal']]
export function Assistant({ enabled, productId, dealId }: { enabled: boolean; productId?: string; dealId?: string }) {
  if (!enabled) return null
  return <section><h2>Sales assistant</h2><Form to={{ path: '/partner/assistant' }} submit="Write a draft">{productId && <input type="hidden" name="productId" value={productId} />}{dealId && <input type="hidden" name="dealId" value={dealId} />}
    <Field label="What do you need?"><select name="purpose"><Choices from={dealId ? ASK : ASK.slice(0, 3)} /></select></Field><Field label="Language"><input name="language" placeholder="English" /></Field>
    <Field label="Details or question" wide><textarea name="question" rows={2} /></Field></Form><p><small>Drafts are written by AI from the published product facts. Read them before you send them.</small></p></section>
}

/** The lines and totals of a quote or an invoice. */
export function Sums({ d, rate }: { d: Row; rate?: string }) {
  const gross = d.subtotal_minor ?? (BigInt(d.base_minor) + BigInt(d.discount_minor)).toString(), c = d.currency
  const sums = invoiceTotals(BigInt(d.base_minor), d.tax_bps ?? 0), tax = d.tax_minor ?? sums.taxMinor.toString(), total = d.total_minor ?? sums.totalMinor.toString()
  return <><Table cols={['Item', { label: 'Quantity', num: true }, { label: 'Price each', num: true }, { label: 'Amount', num: true }]} empty="" rows={d.lines.map((l: Row) => [l.name, l.quantity, <Money key="p" v={l.unitPriceMinor} c={c} />, <Money key="a" v={(BigInt(l.unitPriceMinor) * BigInt(l.quantity)).toString()} c={c} />])} />
    <div className="sum">{([['Subtotal', gross], d.discount_minor !== '0' && ['Discount', `-${d.discount_minor}`], [`Tax${rate ?? (d.tax_bps !== undefined ? `, ${d.tax_bps / 100}%` : '')}`, tax], ['Total', total]].filter(Boolean) as Array<[string, string]>).map(([k, v]) => <div key={k}><span>{k}</span><Money v={v} c={c} /></div>)}</div></>
}
export const dealLink = (base: string, id: string, text: string) => <Link href={`${base}/deals/${id}`}>{text}</Link>
