import { CourseForm } from '@/components/course.tsx'
import { Form } from '@/components/form.tsx'
import { Head, Status } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Course({ params }: { params: Promise<{ id: string }> }) {
  const [c, { products, published }] = await Promise.all([load(`/desk/courses/${encodeURIComponent((await params).id)}`), load('/desk/content')])
  const live = c.status === 'published'
  return <><Head crumbs={[['Training', '/desk/training']]} title={c.title}>{c.summary}</Head><p><Status v={c.status} /></p>
    <Form to={{ path: `/desk/courses/${c.id}/status`, done: live ? 'Taken down' : 'Published' }} submit={live ? 'Take down' : 'Publish course'} quiet={live}><input type="hidden" name="status" value={live ? 'retired' : 'published'} /></Form>
    <section><h2>Edit</h2><CourseForm c={c} products={products} material={published} /></section></>
}
