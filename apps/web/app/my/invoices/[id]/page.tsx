import Invoice from '@/app/c/[token]/invoices/[id]/page.tsx'
/** The same page as behind a private link, opened by the account. */
export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ payment?: string }> }) { return <Invoice params={params.then(({ id }) => ({ token: 'me', id }))} searchParams={searchParams} /> }
