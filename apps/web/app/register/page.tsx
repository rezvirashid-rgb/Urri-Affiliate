import Link from 'next/link'
import { Field, Form } from '@/components/form.tsx'
import { Entry } from '@/components/front.tsx'
import { CountrySelect } from '@/components/ui.tsx'

export const metadata = { title: 'Create an account' }
export default function Register() {
  return <Entry title="Create your account" cover={<><h1>Everything you buy from us, in one place.</h1><p>Ask questions, compare quotes, pay invoices and get support. Your colleagues can join you.</p></>}>
    <Form auth="/auth/register" submit="Create account">
      <input type="hidden" name="kind" value="customer" />
      <Field label="Company"><input name="orgName" autoComplete="organization" required /></Field><Field label="Country"><CountrySelect /></Field>
      <Field label="Your name"><input name="name" autoComplete="name" required /></Field><Field label="Website"><input name="website" type="url" placeholder="https://" /></Field>
      <Field label="Email" hint="Already bought from us? Use the same address and your orders appear here."><input name="email" type="email" autoComplete="email" required /></Field>
      <Field label="Password" hint="At least 10 characters"><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field></Form>
    <p>Already registered? <Link href="/login">Sign in</Link></p><p>Do you want to sell our products? <Link href="/register/partner">Register as a sales partner</Link></p></Entry>
}
