import { News } from '@/components/office.tsx'
export default async function Page({ searchParams }: { searchParams: Promise<{ group?: string }> }) { return <News base="/desk" group={(await searchParams).group} /> }
