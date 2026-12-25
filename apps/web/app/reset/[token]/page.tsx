import type { Metadata } from 'next'
import { Field, Form } from '@/components/form.tsx'
import { Entry } from '@/components/front.tsx'

export const metadata: Metadata = { robots: { index: false }, referrer: 'no-referrer' }
export default async function Reset({ params }: { params: Promise<{ token: string }> }) {
  return <Entry title="Choose a new password"><Form to={{ path: `/auth/reset/${encodeURIComponent((await params).token)}`, next: '/login?changed=1' }} submit="Save password">
    <Field label="New password" hint="At least 10 characters. You will be signed out everywhere else." wide><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field></Form></Entry>
}
