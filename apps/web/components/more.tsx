'use client'
import { useActionState, useState } from 'react'
import { send, type FormState } from '@/lib/actions.ts'

/** Adding users to a subscription: the price is shown first, and agreeing sends the same numbers back. */
export function MoreUsers({ path, addon }: { path: string; addon?: { id: string; name: string }[] }) {
  const [choice, setChoice] = useState(addon?.[0]?.id ?? '')
  const [quantity, setQuantity] = useState('1'), [priced, setPriced] = useState('')
  const [price, ask, asking] = useActionState<FormState, FormData>(send.bind(null, { path: `${path}/price` }), {})
  const [made, agree, agreeing] = useActionState<FormState, FormData>(send.bind(null, { path, done: 'Added. The invoice is under your invoices.' }), {})
  if (made.done) return <p role="status" className="said">{made.done}</p>
  return <details className="open"><summary>{addon ? 'Add an add-on' : 'Add users'}</summary><div>
    <form className="form" action={(d) => { setPriced(quantity + choice); ask(d) }}>
      {addon && <label className="field"><span>Add-on</span><select name="optionId" value={choice} onChange={(e) => setChoice(e.target.value)}>{addon.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
      <label className="field"><span>{addon ? 'How many' : 'How many more'}</span><input name="quantity:int" type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} required /></label>
      <div className="form-end"><button className="button quiet" disabled={asking}>Show the price</button>{price.error && <p role="status" className="said error">{price.error}</p>}</div></form>
    {price.text && priced === quantity + choice && <form className="form" action={agree}><p className="wide"><strong>{price.text}</strong></p><input type="hidden" name="quantity:int" value={quantity} />{addon && <input type="hidden" name="optionId" value={choice} />}<input type="hidden" name="expected" value={price.amount} />
      <div className="form-end"><button className="button" disabled={agreeing}>Agree and add</button>{made.error && <p role="status" className="said error">{made.error}</p>}</div></form>}
  </div></details>
}
