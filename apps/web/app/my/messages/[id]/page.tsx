import Conversation from '@/app/c/[token]/messages/[id]/page.tsx'
/** The same page as behind a private link, opened by the account. */
export default function Page({ params }: { params: Promise<{ id: string }> }) { return <Conversation params={params.then(({ id }) => ({ token: 'me', id }))} /> }
