import { Demo, dealLink, MODES, when } from '@/components/deal.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { Choices, Empty, Head, Status, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Demos() {
  const [{ demos, slots, offers, team }, user] = await Promise.all([load('/supplier/demos'), me()]), act = user!.can.includes('deals')
  return <><Head title="Demos">All times are in UTC.</Head>
    <section><h2>Your free times</h2><Table cols={['Time', 'Offer', 'Status', 'Action']} empty="No free times yet. Partners can book a time you add here without waiting for you." keys={slots.map((s: Row) => s.id)} rows={slots.map((s: Row) => [when(s), s.offer_title, <Status key="s" v={s.booked ? 'confirmed' : 'waiting'} label={s.booked ? 'Booked' : 'Free'} />, act && !s.booked ? <Form key="d" to={{ method: 'DELETE', path: `/work/demo-slots/${s.id}`, done: 'Removed' }} submit="Remove" quiet /> : ''])} />
      {act && offers.length > 0 && <Open label="Add a free time"><Form to={{ path: '/work/demo-slots', done: 'Time added' }} submit="Add time"><Field label="Offer"><select name="offerId">{offers.map((o: Row) => <option key={o.id} value={o.id}>{o.title}</option>)}</select></Field><Field label="How"><select name="mode"><Choices from={MODES} /></select></Field><Field label="Start (UTC)"><input name="startsAt:utc" type="datetime-local" required /></Field><Field label="Minutes"><input name="minutes:int" type="number" min={10} max={480} defaultValue={45} required /></Field><Field label="Place" hint="For a demo in person" wide><input name="place" /></Field></Form></Open>}</section>
    <section><h2>Demos</h2>{demos.length === 0 ? <Empty>No demo has been requested yet.</Empty> : <ul className="review">{demos.map((d: Row) => <Demo key={d.id} d={d} side="supplier" act={act} team={team} hidden={d.brand_mode === 'platform'}><p>{dealLink('/supplier', d.opportunity_id, d.customer_name)}, {d.product_name}, introduced by {d.partner_name}</p></Demo>)}</ul>}</section></>
}
