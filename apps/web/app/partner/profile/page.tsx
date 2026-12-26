import { AlertsSection } from '@/components/alerts-section.tsx'
import { Field, Form } from '@/components/form.tsx'
import { Profile } from '@/components/office.tsx'
import { Status } from '@/components/ui.tsx'
import { me } from '@/lib/api.ts'
import { MyTransfer } from '@/components/transfers.tsx'
import { setLanguage } from '@/lib/actions.ts'
import { lang } from '@/lib/i18n.ts'
export default async function Page() {
  const now = await lang()
  const user = await me()
  return <><Profile />
    {user?.smsReady && user.phone && <section><h2>Mobile number check</h2>{user.phoneVerified ? <p><Status v="verified" /> {user.phone}</p> : <><p className="muted">We send a six-figure code to {user.phone}.</p>
      <Form to={{ path: '/auth/phone/send', done: 'Code sent' }} submit="Send a code" quiet />
      <Form to={{ path: '/auth/phone/verify', done: 'Number verified' }} submit="Verify"><Field label="Code from the message"><input name="code" inputMode="numeric" autoComplete="one-time-code" required /></Field></Form></>}</section>}
    {user?.whatsappReady && user.phone && <section><h2>WhatsApp notices</h2><p className="muted">{user.whatsapp ? `Referral and money notices are sent to ${user.phone}.` : `Get referral and money notices on WhatsApp at ${user.phone}.`}</p>
      <Form to={{ method: 'PUT', path: '/auth/me/whatsapp', done: 'Saved' }} submit={user.whatsapp ? 'Stop WhatsApp notices' : 'Send me WhatsApp notices'} quiet><input type="hidden" name="on:bool" value={String(!user.whatsapp)} /></Form></section>}
    <section><h2>Language / ভাষা</h2><p className="muted">Partner pages and your emails are in Bangla. What people have typed stays as they wrote it.</p>
      <form action={setLanguage} className="switcher" aria-label="Language">{([['en', 'English'], ['bn', 'বাংলা']] as const).map(([v, label]) => <button key={v} name="lang" value={v} lang={v} aria-pressed={now === v}>{label}</button>)}</form></section>
    <AlertsSection />
    <MyTransfer /></>
}
