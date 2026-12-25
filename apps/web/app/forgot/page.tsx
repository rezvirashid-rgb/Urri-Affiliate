import Link from 'next/link'
import { Field, Form } from '@/components/form.tsx'
import { Entry } from '@/components/front.tsx'

export default function Forgot() {
  return <Entry title="Set a new password"><Form to={{ path: '/auth/forgot', done: 'If this address has an account, a link is on its way. It works for a short time.' }} submit="Send link">
    <Field label="Email" wide><input name="email" type="email" autoComplete="email" required /></Field></Form><p><Link href="/login">Back to sign in</Link></p></Entry>
}
