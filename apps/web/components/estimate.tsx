import { amountOf } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

/** What one new customer would earn, by the rules that pay real commission. */
export async function Estimate({ product, sale, payments }: { product: Row; sale?: string; payments?: string }) {
  const repeats = product.billing !== 'one_time'
  const amount = Number(sale) > 0 ? Number(sale) : 0, times = Math.min(36, Math.max(1, Math.round(Number(payments) || 1)))
  const e = amount && amount <= 1_000_000_000 ? await load(`/partner/products/${product.id}/estimate?sale=${amount}&payments=${times}`) : null
  return <section id="estimate"><h2>What would I earn?</h2>
    <form className="form" action="#estimate">
      <div className="field"><label><span>Sale before tax, in {product.currency}{repeats ? ', each payment' : ''}</span><input name="sale" inputMode="decimal" defaultValue={sale} required /></label></div>
      {repeats && <div className="field"><label><span>Payments the customer makes</span><input name="payments" inputMode="numeric" defaultValue={payments ?? '12'} /></label></div>}
      <div className="form-end"><button className="button quiet">Work it out</button></div>
    </form>
    {e && <><p><strong>{amountOf(e.totalMinor, e.currency)}</strong> from one new customer{e.payments.length > 1 ? ` over ${e.payments.length} payments` : ''}.</p>
      <ul className="notes">{e.payments.slice(0, 3).map((p: Row) => <li key={p.payment}>Payment {p.payment}: {amountOf(p.amountMinor, e.currency)} <small>{p.how}</small></li>)}{e.steps.map((s: Row) => <li key={s.stage}>{s.stage === 'demo' ? 'Completed demo' : 'Qualified customer'}: {amountOf(s.amountMinor, e.currency)} <small>paid once</small></li>)}</ul>
      <p><small>An estimate, not a promise. It assumes the whole sale is yours and is paid in full.</small></p></>}
  </section>
}
