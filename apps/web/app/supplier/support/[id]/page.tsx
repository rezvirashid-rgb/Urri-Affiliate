import { Ticket } from '@/components/office.tsx'
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Ticket base="/supplier" id={(await params).id} /> }
