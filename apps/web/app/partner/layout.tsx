import type { ReactNode } from 'react'
import { Field, Form } from '@/components/form.tsx'
import { Shell } from '@/components/ui.tsx'
import { load, me } from '@/lib/api.ts'

export default async function Layout({ children }: { children: ReactNode }) {
  const user = await me()
  const terms = user ? await load('/account/terms') : { due: false }
  return <Shell kind="partner">{terms.due && <section className="notice"><h2>Our terms have changed</h2>{user!.can.includes('account')
    ? <Form to={{ path: '/account/terms', done: 'Accepted' }} submit="Accept terms"><label className="check wide"><input type="checkbox" name="accept:bool" required />I accept the current platform terms and privacy policy (version {terms.version}).</label></Form>
    : <p>The owner of your organization needs to accept the new version.</p>}</section>}{children}</Shell>
}
