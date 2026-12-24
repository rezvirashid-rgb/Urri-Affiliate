import Link from 'next/link'
import { Field, Form } from '@/components/form.tsx'
import { CountrySelect } from '@/components/ui.tsx'
import { PLATFORM } from '@/lib/api.ts'

export default async function Register({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const supplier = (await searchParams).as === 'supplier'
  return (
    <div className="entry">
      <div className="cover"><Link href="/" className="brand">{PLATFORM}</Link>
        <h1>{supplier ? 'We sell it. You deliver it.' : 'Sell what your clients already need.'}</h1>
        <p>{supplier ? 'You set your terms. We handle partners, customers and payment.' : 'Free to join. You see your share before you start selling.'}</p></div>
      <main><h1>{supplier ? 'Create a company account' : 'Create a partner account'}</h1>
        <Form auth="/auth/register" submit="Create account">
          <input type="hidden" name="kind" value={supplier ? 'supplier' : 'partner'} />
          <Field label={supplier ? 'Company name' : 'Business or trading name'}><input name="orgName" autoComplete="organization" required /></Field>
          <Field label="Country"><CountrySelect /></Field>
          <Field label="Website"><input name="website" type="url" placeholder="https://" /></Field>
          {supplier ? <Field label="Brand and product names" hint="Separated by commas. We use these to keep your name private where you sell under ours."><input name="brandWords:list" /></Field>
            : <Field label="Industries you know" hint="Separated by commas"><input name="industries:list" /></Field>}
          <Field label={supplier ? 'What you offer' : 'Your sales experience'} wide><textarea name="about" rows={3} /></Field>
          <Field label="Your name"><input name="name" autoComplete="name" required /></Field>
          <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
          <Field label="Password" hint="At least 10 characters"><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
        </Form>
        <p>Already registered? <Link href="/login">Sign in</Link></p>
      </main>
    </div>
  )
}
