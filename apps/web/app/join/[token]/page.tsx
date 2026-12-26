import type { Metadata } from 'next'
import { Field, Form } from '@/components/form.tsx'
import { Entry } from '@/components/front.tsx'
import { CountrySelect, label } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export const metadata: Metadata = { robots: { index: false }, referrer: 'no-referrer' }
export default async function Join({ params }: { params: Promise<{ token: string }> }) {
  const token = encodeURIComponent((await params).token)
  const invite = await load(`/auth/invites/${token}`)
  return <Entry title={invite.new_partner ? 'Create your partner account' : `Join ${invite.organization}`} cover={<p>{invite.new_partner ? `${invite.organization} invited you to sell as part of their partner network.` : `You were invited as ${label(invite.role)}.`}</p>}>
    {invite.shares && <p className="notice">If you leave {invite.organization} later, shares already recorded for you stay yours. {invite.keep_pending ? 'Referrals you made that are still open continue to count for you.' : 'Referrals you made that have not yet earned a commission no longer count for you.'}</p>}
    <Form auth={`/auth/invites/${token}`} submit="Accept invitation"><p className="wide">{invite.existing ? `You already have an account for ${invite.email}. Enter its password to add ${invite.organization} to it. Your personal referrals stay separate.` : invite.email ? `Your account uses ${invite.email}.` : `You were invited on ${invite.phone}. Your account uses the email address you give here.`}</p>
      {invite.new_partner && <><Field label="Business or trading name"><input name="orgName" required /></Field><Field label="Country"><CountrySelect /></Field></>}
      {!invite.email && <Field label="Your email" hint="You sign in with it"><input name="email" type="email" autoComplete="email" required /></Field>}
      {!invite.existing && <Field label="Your name"><input name="name" autoComplete="name" required /></Field>}
      <Field label="Password" hint={invite.existing ? undefined : 'At least 10 characters'}><input name="password" type="password" autoComplete={invite.existing ? 'current-password' : 'new-password'} minLength={10} required /></Field></Form>
    <Form to={{ path: `/auth/invites/${token}/decline`, next: '/' }} submit="Decline invitation" quiet /></Entry>
}
