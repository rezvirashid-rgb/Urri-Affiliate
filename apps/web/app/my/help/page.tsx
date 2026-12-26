import { HelpCentre } from '@/components/help.tsx'
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) { return <HelpCentre who="customer" q={(await searchParams).q} /> }
