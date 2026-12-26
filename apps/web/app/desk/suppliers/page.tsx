import Link from 'next/link'
import { Open } from '@/components/form.tsx'
import { Sum, SupplierForm } from '@/components/supplier.tsx'
import { countryName, day, Empty, Head, Status, Table } from '@/components/ui.tsx'
import { active, Filters, matches, nothing } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Suppliers({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const [params, all] = await Promise.all([searchParams, load<Row[]>('/desk/suppliers')]), on = active(params)
  const suppliers = all.filter((s) => matches(on.q, s.name, s.contact_name, s.contact_email)), soon = new Date(Date.now() + 60 * 86_400_000)
  return <><Head title="Suppliers">Where your products come from and what you pay for them. Only your team can see this. Suppliers cannot sign in.</Head>
    <Open label="Add a supplier"><SupplierForm /></Open>
    {all.length > 0 && <Filters path="/desk/suppliers" on={on} search="Supplier or contact" />}
    {suppliers.length === 0 && on.q ? <Empty>{nothing(on, '/desk/suppliers', '')}</Empty> : <Table cols={['Supplier', 'Contact', { label: 'Products', num: true }, 'Contract until', 'Bank account', { label: 'You owe', num: true }, { label: 'Paid so far', num: true }]} empty="No suppliers yet. Add the companies you get your products from." rows={suppliers.map((s) => [
      <><Link href={`/desk/suppliers/${s.id}`}>{s.name}</Link><small>{countryName(s.country)}{s.status !== 'active' && ', stopped'}</small></>, <>{s.contact_name || 'Not given'}<small>{s.contact_email}</small></>, s.products,
      s.contract_until ? <span className={new Date(s.contract_until) < soon ? 'late' : ''}>{day(s.contract_until)}</span> : 'Not given',
      s.account ? <Status key="a" v={s.account} label={s.account === 'submitted' ? 'To check' : 'Checked'} /> : 'None yet', <Sum key="o" money={s.money} of={['waiting', 'payable', 'held']} />, <Sum key="p" money={s.money} of={['paid']} />])} />}</>
}
