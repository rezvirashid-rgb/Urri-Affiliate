import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Field, Form } from '@/components/form.tsx'
import { homeOf, me, PLATFORM } from '@/lib/api.ts'

export default async function Login() {
  const user = await me()
  if (user) redirect(homeOf(user.kind))
  return (
    <div className="entry">
      <div className="cover"><Link href="/" className="brand">{PLATFORM}</Link></div>
      <main><h1>Sign in</h1>
        <Form auth="/auth/login" submit="Sign in">
          <Field label="Email" wide><input name="email" type="email" autoComplete="email" required /></Field>
          <Field label="Password" wide><input name="password" type="password" autoComplete="current-password" required /></Field>
        </Form>
        <p>New here? <Link href="/register">Create a partner account</Link> or <Link href="/register?as=supplier">a company account</Link>.</p>
      </main>
    </div>
  )
}
