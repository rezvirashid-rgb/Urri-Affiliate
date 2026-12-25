import Request from '@/app/c/[token]/support/[id]/page.tsx'
/** The same page as behind a private link, opened by the account. */
export default function Page({ params }: { params: Promise<{ id: string }> }) { return <Request params={params.then(({ id }) => ({ token: 'me', id }))} /> }
