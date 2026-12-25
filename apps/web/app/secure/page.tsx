import { redirect } from 'next/navigation'
import { TwoStep } from '@/components/office.tsx'
import { Form } from '@/components/form.tsx'
import { homeOf, me, PLATFORM } from '@/lib/api.ts'
import { signOut } from '@/lib/actions.ts'

/** The only page open to someone whose role needs two-step sign-in and who has not set it up. */
export default async function Secure() {
  const user = await me()
  if (!user) redirect('/login')
  if (!user.setUpTwoStep) redirect(homeOf(user.kind))
  return (
    <div className="entry">
      <div className="cover"><span className="brand">{PLATFORM}</span></div>
      <main><h1>Protect your account</h1>
        <p>Your role can see or move money, so signing in needs a second step. Set it up once to continue.</p>
        <TwoStep on={false} />
        <form action={signOut}><button type="submit" className="button quiet">Sign out</button></form>
      </main>
    </div>
  )
}
