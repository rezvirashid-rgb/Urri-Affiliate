'use client'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Field, Form } from './form.tsx'
import { Steps } from './steps.tsx'

const BUSINESS = ['Private company', 'Public company', 'Partnership', 'Sole proprietorship', 'Non-profit', 'Government body', 'Other']

const DRAFT = 'partner-sign-up'
/** Joining as one person or as an organization. The rest of the profile can be completed later. */
export function PartnerSignUp({ countries, resume }: { countries: ReactNode; resume?: Record<string, string> }) {
  const [type, setType] = useState<'individual' | 'organization'>(resume?.accountType === 'organization' ? 'organization' : 'individual'), [last, setLast] = useState(false)
  const [at, setAt] = useState(Number(resume?.step ?? 0) || 0), [saved, setSaved] = useState('{}')
  const person = type === 'individual'
  useEffect(() => { if (at >= (person ? 1 : 2)) setLast(true) }, [])
  // What has been typed stays on this device until the form is sent, so it can be finished later. Passwords and ticks are never kept.
  const box = useRef<HTMLDivElement>(null), draft = useRef<Record<string, string>>({})
  const kept = () => [...box.current!.querySelectorAll<HTMLInputElement>('input, select, textarea')].filter((f) => f.name && !['password', 'radio', 'checkbox', 'hidden'].includes(f.type))
  useEffect(() => {
    try { draft.current = JSON.parse(localStorage.getItem(DRAFT) ?? '{}') } catch { draft.current = {} }
    draft.current = { ...draft.current, ...resume }
    if (draft.current.accountType === 'organization') setType('organization')
  }, [])
  useEffect(() => { for (const f of kept()) if (!f.value && draft.current[f.name]) f.value = draft.current[f.name]!; setSaved(JSON.stringify({ ...draft.current, accountType: type, step: String(at) })) }, [type, at])
  const keep = (accountType: string = type) => {
    for (const f of kept()) if (f.value) draft.current[f.name] = f.value
    localStorage.setItem(DRAFT, JSON.stringify({ ...draft.current, accountType }))
    setSaved(JSON.stringify({ ...draft.current, accountType, step: String(at) }))
  }
  const login = <>
    <Field label="Your name"><input name="name" autoComplete="name" required /></Field>
    <Field label="Mobile number" hint="With the country code, like +880"><input name="mobile" type="tel" autoComplete="tel" pattern="\+[0-9 ]{7,18}" required /></Field>
    <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
    <Field label="Password" hint="At least 10 characters"><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field></>
  const terms = <label className="check wide"><input type="checkbox" name="acceptTerms:bool" required /><span>I accept the platform terms and the privacy policy.</span></label>
  const about = <>
    <Field label="Country">{countries}</Field>
    <Field label="Website"><input name="website" type="url" placeholder="https://" /></Field>
    <Field label="Industries you know" hint="Separated by commas"><input name="industries:list" /></Field>
    <Field label="Your sales experience" wide><textarea name="about" rows={3} /></Field></>
  const steps = person ? [{ title: 'Sign-in details', body: login }, { title: 'About you', body: <>{about}{terms}</> }] : [
    { title: 'Sign-in details', body: login },
    { title: 'Organization', body: <>
      <Field label="Trading name" hint="The name customers know"><input name="orgName" autoComplete="organization" required /></Field>
      <Field label="Legal name" hint="As on the registration papers"><input name="legalName" required /></Field>
      <Field label="Type of business"><select name="businessType" required defaultValue=""><option value="" disabled>Choose one</option>{BUSINESS.map((b) => <option key={b}>{b}</option>)}</select></Field>
      <Field label="Business email"><input name="contactEmail" type="email" /></Field>
      <Field label="Business phone"><input name="contactPhone" type="tel" /></Field>
      <Field label="Business address" wide><input name="address" autoComplete="street-address" /></Field>{about}</> },
    { title: 'Representative and terms', body: <>
      <Field label="Authorized representative" hint="Who may sign for the organization"><input name="representativeName" required /></Field>
      <Field label="Their position"><input name="representativeRole" required /></Field>{terms}</> }]
  return <><div ref={box} onInput={() => keep()} onSubmit={() => localStorage.removeItem(DRAFT)}><Form auth="/auth/register" submit="Create account" className={`stepped ${last ? '' : 'not-last'}`}>
    <input type="hidden" name="kind" value="partner" />
    <fieldset className="choice wide"><legend>I am joining as</legend>
      {([['individual', 'An individual', 'I refer customers myself.'], ['organization', 'An organization', 'My business has a team.']] as const).map(([v, title, text]) =>
        <label key={v}><input type="radio" name="accountType" value={v} checked={type === v} onChange={() => { keep(v); setType(v); setLast(false) }} /><span><strong>{title}</strong><small>{text}</small></span></label>)}</fieldset>
    <Steps key={type} steps={steps} start={at} onStep={(i) => { setAt(i); setLast(i === steps.length - 1) }} />
  </Form></div>
    <details><summary>Finish later, on any device</summary><Form to={{ path: '/auth/register/drafts', done: 'Check your email. The link works for 7 days.' }} submit="Email me a link" quiet keep>
      <input type="hidden" name="data:json" value={saved} readOnly /><Field label="Send it to" wide><input name="email" type="email" autoComplete="email" required /></Field></Form></details></>
}
