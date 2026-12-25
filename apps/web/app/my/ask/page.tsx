import { Ask } from '@/components/front.tsx'
import { Head } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Page({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const [{ products }, q] = await Promise.all([load('/my'), searchParams])
  return <><Head title="Ask or get a quote">Tell us what you need. The answer comes by email and appears in your account.</Head><Ask products={products} chosen={q.product} next="/my" /></>
}
