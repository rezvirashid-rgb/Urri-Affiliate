import { ContentFields } from '@/components/content.tsx'
import { Form, Open } from '@/components/form.tsx'
import { kindName } from '@/components/front.tsx'
import { day, Empty, Head, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Content() {
  const { content, offers } = await load('/supplier/content')
  return <><Head title="Sales material">Give partners what they need to sell. We check each item, and remove your name where you sell under ours.</Head>
    <Table cols={['Material', 'Offer', 'Status', 'Action']} empty="Nothing yet. A short overview and three common questions are a good start." keys={content.map((c: Row) => c.id)} rows={content.map((c: Row) => [<><strong>{c.title}</strong><small>{kindName(c.kind)}, {day(c.created_at)}{c.file_id && <>, <a href={`/download/account/files/${c.file_id}`}>file</a></>}</small></>, c.offer_title,
      <><Status v={c.status} label={c.status === 'submitted' ? 'Being checked' : undefined} />{c.decision_note && <small>{c.decision_note}</small>}</>, c.status !== 'retired' && c.status !== 'rejected' ? <Form key="d" to={{ method: 'DELETE', path: `/supplier/content/${c.id}`, done: 'Withdrawn' }} submit="Withdraw" quiet /> : ''])} />
    {offers.length === 0 ? <Empty>You can add material once an offer is approved.</Empty> : offers.map((o: Row) => <Open key={o.id} label={`Add material for ${o.title}`}><Form to={{ path: `/supplier/offers/${o.id}/content`, done: 'Sent for a check' }} submit="Send material"><ContentFields kind /></Form></Open>)}</>
}
