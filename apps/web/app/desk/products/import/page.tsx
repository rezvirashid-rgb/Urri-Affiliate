import Link from 'next/link'
import { ImportSheet } from '@/components/import.tsx'
import { Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Import() {
  const [columns, { suppliers, categories }] = await Promise.all([load<Row[]>('/desk/import/columns'), load('/desk/products')])
  const names = (needed: boolean) => columns.filter((c) => c.required === needed).map((c) => c.title).join(', ')
  return <><Head title="Import products">Add many products at once. Each one arrives as a draft, and partners see it after you publish it.</Head>
    <section><h2>Prepare your sheet</h2><ol className="numbered">
      <li>Put one product on each row, up to 200, with these headings: {names(true)}. You can also add {names(false)}.</li>
      <li>Write the supplier&apos;s name as it stands under <Link href="/desk/suppliers">Suppliers</Link>. {suppliers.length ? `Now there: ${suppliers.map((s: Row) => s.name).join(', ')}.` : 'You have none yet, so add them first.'}</li>
      <li>Billing is one-time, monthly or annual. Category is one of: {categories.filter((c: Row) => c.active).map((c: Row) => c.name).join(', ')}.</li>
      <li>Brand is own when you sell it under your name, or supplier when its original brand must be shown. Separate features with a semicolon.</li></ol>
      <p><a href="/desk/products/import/template" download>Download an example sheet</a></p></section>
    <section><h2>Your sheet</h2><ImportSheet /></section></>
}
