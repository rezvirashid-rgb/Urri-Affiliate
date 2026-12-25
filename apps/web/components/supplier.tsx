import type { Row } from '@/lib/api.ts'
import { Field, Form, Open } from './form.tsx'
import { Choices, countryName, CountrySelect, Empty, Money, Status } from './ui.tsx'

export function SupplierForm({ s }: { s?: Row }) {
  return <Form to={s ? { method: 'PUT', path: `/desk/suppliers/${s.id}`, done: 'Supplier saved' } : { path: '/desk/suppliers', next: '/desk/suppliers/:id' }} submit={s ? 'Save supplier' : 'Add supplier'}>
    <Field label="Company name"><input name="name" defaultValue={s?.name} required /></Field><Field label="Country"><CountrySelect value={s?.country} /></Field>
    <Field label="Website"><input name="website" type="url" placeholder="https://" defaultValue={s?.website ?? ''} /></Field>
    <Field label="Names to keep hidden" hint="Their brands and product names, separated by commas. Partners and customers never see a text with one of them."><input name="brandWords:list" defaultValue={s?.brand_words.join(', ')} /></Field>
    <Field label="Contact person"><input name="contactName" defaultValue={s?.contact_name} /></Field><Field label="Contact email"><input name="contactEmail" type="email" defaultValue={s?.contact_email} /></Field>
    <Field label="Contact phone"><input name="contactPhone" type="tel" defaultValue={s?.contact_phone} /></Field><Field label="Contract until"><input name="contractUntil" type="date" defaultValue={s?.contract_until ?? ''} /></Field>
    <Field label="Payment terms" hint="For example 30 days after delivery" wide><input name="paymentTerms" defaultValue={s?.payment_terms} /></Field>
    <Field label="Private notes" wide><textarea name="notes" rows={3} defaultValue={s?.notes} /></Field>
    {s && <Field label="Status"><select name="status" defaultValue={s.status === 'suspended' ? 'suspended' : 'active'}><Choices from={[['active', 'In use'], ['suspended', 'Stopped. No new products from them.']]} /></select></Field>}</Form>
}

/** Amounts per currency, as the API groups them. */
export function Sum({ money, of }: { money: Row; of: Array<'waiting' | 'payable' | 'paid' | 'held'> }) {
  const rows = Object.entries(money ?? {}).map(([c, m]) => [c, of.reduce((a, k) => a + BigInt((m as Row)[k]), 0n)] as const).filter(([, v]) => v !== 0n)
  return rows.length === 0 ? <>None</> : <>{rows.map(([c, v]) => <div key={c}><Money v={v.toString()} c={c} /></div>)}</>
}

export function AccountFields({ country }: { country?: string }) {
  return <><Field label="Type"><select name="method"><Choices from={[['bank', 'Bank account'], ['mobile_wallet', 'Mobile wallet']]} /></select></Field><Field label="Account holder"><input name="holder" required /></Field><Field label="Bank or wallet"><input name="institution" required /></Field>
    <Field label="Country"><CountrySelect value={country} /></Field><Field label="Account number or IBAN"><input name="accountNumber" autoComplete="off" required /></Field><Field label="Routing or SWIFT code"><input name="routing" /></Field></>
}

/** Bank accounts of a partner or a supplier, as finance checks them. */
export function BankAccounts({ accounts, money, children }: { accounts: Row[]; money: boolean; children?: React.ReactNode }) {
  return <section><h2>Bank accounts</h2>{accounts.length === 0 ? <Empty>None yet.</Empty> : <ul className="review">{accounts.map((a: Row) => <li key={a.id}><div className="title"><h3>{a.institution} {a.hint}</h3><Status v={a.status} label={a.status === 'submitted' ? 'To check' : undefined} /><small>{a.holder}, {countryName(a.country)}</small></div>
    {money && <div className="moves"><Form to={{ path: `/desk/payout-accounts/${a.id}/reveal` }} submit="Show full number" quiet />{a.status === 'submitted' && <><Form to={{ path: `/desk/payout-accounts/${a.id}/decision`, done: 'Confirmed' }} submit="Confirm account"><input type="hidden" name="status" value="verified" /></Form><Form to={{ path: `/desk/payout-accounts/${a.id}/decision`, done: 'Rejected' }} submit="Reject" quiet><input type="hidden" name="status" value="rejected" /></Form></>}</div>}</li>)}</ul>}
    {money && children && <Open label={accounts.length ? 'Use another account' : 'Add an account'}>{children}</Open>}</section>
}
