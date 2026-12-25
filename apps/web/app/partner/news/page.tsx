import { News } from '@/components/office.tsx'
export default async function Page({ searchParams }: { searchParams: Promise<{ group?: string }> }) { return <News base="/partner" group={(await searchParams).group} /> }
