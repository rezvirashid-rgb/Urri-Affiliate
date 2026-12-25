import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Field, Form } from '@/components/form.tsx'
import { homeOf, me, PLATFORM } from '@/lib/api.ts'

export default async function Login({ searchParams }: { searchParams: Promise<{ changed?: string }> }) {
  const user = await me()
  if (user) redirect(homeOf(user.kind))
  return (
    <div className="entry">
      <div className="cover"><Link href="/" className="brand">{PLATFORM}</Link></div>
      <main><h1>Sign in</h1>
        {(await searchParams).changed && <p className="notice">Your new password is saved.</p>}
        <Form auth="/auth/login" submit="Sign in">
          <Field label="Email" wide><input name="email" type="email" autoComplete="email" required /></Field>
          <Field label="Password" wide><input name="password" type="password" autoComplete="current-password" required /></Field>
        </Form>
        <p><Link href="/forgot">Forgot your password?</Link></p>
        <p>New here? <Link href="/register">Create a customer account</Link>, or <Link href="/register/partner">register as a sales partner</Link>.</p>
      </main>
    </div>
  )
}
