import { Portal } from '@/components/portal.tsx'
export default async function Page({ params }: { params: Promise<{ token: string }> }) { return <Portal token={encodeURIComponent((await params).token)} /> }
