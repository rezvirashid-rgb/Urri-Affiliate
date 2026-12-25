import Link from 'next/link'
import { Form } from './form.tsx'

/** Shown until the owner says the figures are theirs. */
export const MoneyRules = ({ settings }: { settings: Array<{ key: string; value: number }> }) => settings.find((s) => s.key === 'money_rules_confirmed')?.value === 0 ? <section className="notice">
  <p><strong>The money figures are still starting values.</strong> Check the margin, gateway allowance, refund period and large-refund amount in <Link href="/desk/records">Records</Link>, and plan prices, tax rates and smallest payouts in <Link href="/desk/admin">Administration</Link>.</p>
  <Form to={{ method: 'PUT', path: '/desk/settings', done: 'Confirmed' }} submit="These figures are mine" confirm="Confirm that every money figure has been checked?"><input type="hidden" name="key" value="money_rules_confirmed" /><input type="hidden" name="value:int" value="1" /></Form>
</section> : null
