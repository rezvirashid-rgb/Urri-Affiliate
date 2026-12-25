import Invoice from '@/app/c/[token]/invoices/[id]/page.tsx'
/** The same page as behind a private link, opened by the account. */
export default function Page({ params }: { params: Promise<{ id: string }> }) { return <Invoice params={params.then(({ id }) => ({ token: 'me', id }))} /> }
