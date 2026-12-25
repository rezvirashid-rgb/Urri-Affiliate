import type { Metadata } from 'next'
import { Form } from '@/components/form.tsx'
import { Entry } from '@/components/front.tsx'

/** A button, because mail scanners open links on their own. */
export const metadata: Metadata = { robots: { index: false }, referrer: 'no-referrer' }
export default async function Verify({ params }: { params: Promise<{ token: string }> }) {
  return <Entry title="Confirm your email"><Form to={{ path: `/auth/verify/${encodeURIComponent((await params).token)}`, next: '/login' }} submit="Confirm email address" /></Entry>
}
