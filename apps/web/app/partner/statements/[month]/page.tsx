import { Statement } from '@/components/office.tsx'
export default async function Page({ params }: { params: Promise<{ month: string }> }) { return <Statement month={(await params).month} /> }
