import Link from 'next/link'
import { PartnerSignUp } from '@/components/register.tsx'
import { CountrySelect } from '@/components/ui.tsx'
import { PLATFORM } from '@/lib/api.ts'

export default function Register() {
  return (
    <div className="entry">
      <div className="cover"><Link href="/" className="brand">{PLATFORM}</Link>
        <h1>Sell what your clients already need.</h1>
        <p>Free to join. You see your share before you start selling.</p></div>
      <main><h1>Create a partner account</h1>
        <PartnerSignUp countries={<CountrySelect />} />
        <p>Already registered? <Link href="/login">Sign in</Link></p>
      </main>
    </div>
  )
}
