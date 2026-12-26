import Link from 'next/link'
import { PartnerSignUp } from '@/components/register.tsx'
import { CountrySelect } from '@/components/ui.tsx'
import { api, PLATFORM } from '@/lib/api.ts'

export default async function Register({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { resume, email, name } = await searchParams
  // Coming from Google, the name and email are already known.
  const known = typeof email === 'string' ? { email, ...(typeof name === 'string' && { name }) } : undefined
  const found = typeof resume === 'string' ? await api(`/auth/register/drafts/${encodeURIComponent(resume)}`) : undefined
  return (
    <div className="entry">
      <div className="cover"><Link href="/" className="brand">{PLATFORM}</Link>
        <h1>Sell what your clients already need.</h1>
        <p>Free to join. You see your share before you start selling.</p></div>
      <main><h1>Create a partner account</h1>
        {found && !found.ok && <p className="notice">That link no longer works. Start again below.</p>}
        <PartnerSignUp countries={<CountrySelect />} resume={found?.ok ? await found.json() : known} />
        <p>Already registered? <Link href="/login">Sign in</Link></p>
      </main>
    </div>
  )
}
