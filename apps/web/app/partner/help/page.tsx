import { HelpCentre } from '@/components/help.tsx'
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) { return <HelpCentre who="partner" q={(await searchParams).q} /> }
