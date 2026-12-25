import Quote from '@/app/c/[token]/quotes/[id]/page.tsx'
/** The same page as behind a private link, opened by the account. */
export default function Page({ params }: { params: Promise<{ id: string }> }) { return <Quote params={params.then(({ id }) => ({ token: 'me', id }))} /> }
