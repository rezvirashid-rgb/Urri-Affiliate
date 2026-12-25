import Link from 'next/link'
import { Field, Form } from '@/components/form.tsx'
import { day, Head, Money, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Bank() {
  const { lines } = await load('/desk/bank')
  return <><Head title="Bank statement">A line with an invoice or payout number and the exact amount is booked when you add the statement. The rest waits here.</Head>
    <p><Link href="/desk/money">Back to money</Link></p>
    <Form to={{ path: '/desk/bank', done: ':added lines added, :booked booked, :repeated already there' }} submit="Add statement">
      <Field label="Statement file" hint="CSV or Excel with Date, Description and Amount, or Credit and Debit"><input type="file" name="_:file" accept=".csv,.xlsx" required /></Field>
      <Field label="Currency"><input name="currency" defaultValue="USD" maxLength={3} required /></Field></Form>
    <section><h2>Waiting to be matched</h2><Table cols={['Date', 'Description', { label: 'Amount', num: true }, 'Matches', 'Action']} empty="Nothing is waiting." keys={lines.map((l: Row) => l.id)} rows={lines.map((l: Row) => [day(l.line_date), l.description, <Money key="a" v={l.amount_minor} c={l.currency} />, l.suggestion ? `${l.suggestion}, ${l.party}` : 'No match',
      <div key="f" className="moves">{l.suggestion && <Form to={{ path: `/desk/bank/${l.id}/match`, done: 'Recorded' }} submit={l.payout_id ? 'Confirm paid' : 'Record payment'} />}<Form to={{ path: `/desk/bank/${l.id}/ignore`, done: 'Set aside' }} submit="Set aside" quiet /></div>])} /></section></>
}
