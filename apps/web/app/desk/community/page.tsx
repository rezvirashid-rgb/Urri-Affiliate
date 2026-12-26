import { Questions } from '@/components/help.tsx'
import { Head } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Page() {
  const { questions } = await load('/community')
  return <><Head title="Community">Questions from partners and customers. Posts waiting for a check come first.</Head><Questions list={questions} base="/desk/community" desk /></>
}
