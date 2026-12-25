'use client'
import { type ReactNode, useState } from 'react'
import { Field, Form } from './form.tsx'
import { Steps } from './steps.tsx'

const BUSINESS = ['Private company', 'Public company', 'Partnership', 'Sole proprietorship', 'Non-profit', 'Government body', 'Other']

/** Joining as one person or as an organization. The rest of the profile can be completed later. */
export function PartnerSignUp({ countries }: { countries: ReactNode }) {
  const [type, setType] = useState<'individual' | 'organization'>('individual'), [last, setLast] = useState(false)
  const person = type === 'individual'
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
  return <Form auth="/auth/register" submit="Create account" className={`stepped ${last ? '' : 'not-last'}`}>
    <input type="hidden" name="kind" value="partner" />
    <fieldset className="choice wide"><legend>I am joining as</legend>
      {([['individual', 'An individual', 'I refer customers myself.'], ['organization', 'An organization', 'My business has a team.']] as const).map(([v, title, text]) =>
        <label key={v}><input type="radio" name="accountType" value={v} checked={type === v} onChange={() => { setType(v); setLast(false) }} /><span><strong>{title}</strong><small>{text}</small></span></label>)}</fieldset>
    <Steps key={type} steps={steps} onStep={(i) => setLast(i === steps.length - 1)} />
  </Form>
}
