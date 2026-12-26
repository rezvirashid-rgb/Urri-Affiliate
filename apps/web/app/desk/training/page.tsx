import Link from 'next/link'
import { CourseForm } from '@/components/course.tsx'
import { Open } from '@/components/form.tsx'
import { Head, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Training() {
  const { courses, products, published } = await load('/desk/content')
  return <><Head title="Training">Partners read the lessons, then take the test to get a certificate.</Head>
    <p><Link href="/desk/training/people">Who is qualified, exceptions and results</Link></p>
    <Table cols={['Course', 'Product', 'Status', { label: 'Lessons', num: true }, { label: 'Questions', num: true }, { label: 'People passed', num: true }]} empty="No courses yet." rows={courses.map((c: Row) => [<Link key="l" href={`/desk/training/${c.id}`}>{c.title}</Link>, c.product_name ?? 'Every product', <Status key="s" v={c.status} />, c.lessons, c.questions, c.certified])} />
    <Open label="Create a course"><CourseForm products={products} material={published} /></Open></>
}
