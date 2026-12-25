import Link from 'next/link'
import { Field, Form } from '@/components/form.tsx'
import { TYPES } from '@/components/front.tsx'
import { Profit } from '@/components/profit.tsx'
import { Choices, CommissionFields, Empty, Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function NewProduct() {
  const { suppliers, categories, workflows, margin } = await load('/desk/products')
  return <><Head title="Add a product">Saved as a draft. Partners and customers see it after you publish it. They never see your cost, or the supplier when you use your own brand.</Head>
    {suppliers.length === 0 ? <Empty>First <Link href="/desk/suppliers">add the supplier</Link> you get it from.</Empty> :
      <Form to={{ path: '/desk/products', next: '/desk/products/:id' }} submit="Save product as draft">
        <h2 className="wide">What you sell</h2>
        <Field label="Product name"><input name="name" required /></Field>
        <Field label="Type"><select name="productType" defaultValue="saas"><Choices from={TYPES} /></select></Field>
        <Field label="Short summary" wide><input name="summary" required /></Field>
        <Field label="Full description" wide><textarea name="description" rows={4} required /></Field>
        <Field label="Features" hint="One on each line" wide><textarea name="features:lines" rows={4} /></Field>
        <Field label="Category"><select name="supply.categoryId">{categories.filter((c: Row) => c.active).map((c: Row) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Brand shown to customers" hint="Some categories, such as machinery, must show the original brand"><select name="brandMode"><Choices from={[['platform', 'Our own brand'], ['supplier', 'The original brand']]} /></select></Field>

        <h2 className="wide">Where you get it</h2>
        <Field label="Supplier" hint="Only your team sees this"><select name="supply.supplierId" required defaultValue=""><option value="" disabled>Choose a supplier</option>{suppliers.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="The supplier allows our own brand"><select name="supply.whiteLabelAllowed:bool"><option value="true">Yes</option><option value="false">No</option></select></Field>
        <Field label="Customers pay"><select name="supply.billing" defaultValue="monthly"><Choices from={[['monthly', 'Every month'], ['annual', 'Every year'], ['one_time', 'Once']]} /></select></Field>
        <Field label="Currency"><input name="supply.currency" defaultValue="USD" pattern="[A-Z]{3}" maxLength={3} required /></Field>
        <Field label="You pay the supplier" hint="For one unit, each time the customer pays"><input name="supply.netPrice" inputMode="decimal" required /></Field>
        <Field label="Delivery terms" hint="For example live in three working days"><input name="supply.deliveryTerms" /></Field>

        <h2 className="wide">Your price and the partner&apos;s share</h2>
        <Field label="Selling price" hint="Before tax, for one unit"><input name="price" inputMode="decimal" required /></Field><div className="field" />
        <CommissionFields />
        <Profit rules={margin} />
        <Field label="Reason to go below the minimum profit" hint="Admin or finance only. Leave empty normally." wide><input name="overrideReason" /></Field>

        <h2 className="wide">How it is sold</h2>
        <Field label="Sales steps"><select name="workflow"><option value="">Choose for me</option>{workflows.map((w: Row) => <option key={w.key} value={w.key}>{w.name}</option>)}</select></Field>
        <Field label="Who leads the sale"><select name="salesControl"><Choices from={[['shared', 'Partner and our team together'], ['partner_led', 'The partner'], ['supplier_led', 'Our team']]} /></select></Field>
      </Form>}</>
}
