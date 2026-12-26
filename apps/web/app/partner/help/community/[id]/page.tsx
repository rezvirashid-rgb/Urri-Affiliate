import { Question } from '@/components/help.tsx'
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Question id={(await params).id} back="/partner/help#community" /> }
