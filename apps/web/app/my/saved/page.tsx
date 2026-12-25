import Link from 'next/link'
import { Shelf } from '@/components/front.tsx'
import { Form } from '@/components/form.tsx'
import { Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Saved() {
  const { saved } = await load('/my')
  return <><Head title="Saved products">Products you kept to look at again.</Head>
    <Shelf products={saved} href={(p) => `/products/${p.slug}`} empty="Nothing saved yet. Open a product and choose Save for later." note={(p) => <Form to={{ method: 'DELETE', path: `/my/saved/${p.id}`, done: 'Removed' }} submit="Remove" quiet />} />
    <p><Link href="/#products">See all products</Link>{saved.length > 1 && <>, or <Link href={`/compare?with=${saved.slice(0, 3).map((p: Row) => p.slug).join(',')}`}>compare the saved ones</Link></>}.</p></>
}
