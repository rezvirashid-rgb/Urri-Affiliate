import type { Row } from '@/lib/api.ts'
import { Field } from './form.tsx'
import { CountrySelect } from './ui.tsx'

export const PROSPECT: Array<[string, string]> = [['new', 'New'], ['contacted', 'Contacted'], ['interested', 'Interested'], ['not_now', 'Not now']]
export function ProspectFields({ p, products, team }: { p?: Row; products: Row[]; team: Row[] }) {
  const v = (k: string) => p?.[k] ?? ''
  return <>
    <Field label="Company"><input name="name" defaultValue={v('name')} required /></Field><Field label="Country"><CountrySelect value={v('country')} /></Field>
    <Field label="Website"><input name="website" defaultValue={v('website')} /></Field><Field label="City"><input name="city" defaultValue={v('city')} /></Field>
    <Field label="Industry"><input name="industry" defaultValue={v('industry')} /></Field><Field label="Size"><input name="size" placeholder="50 people" defaultValue={v('size')} /></Field>
    <Field label="Budget"><input name="budget" defaultValue={v('budget')} /></Field><Field label="When they need it"><input name="timeline" defaultValue={v('timeline')} /></Field>
    <Field label="Where you met"><input name="origin" defaultValue={v('origin')} /></Field><Field label="Registration number"><input name="regNo" defaultValue={v('reg_no')} /></Field>
    <Field label="Interested in"><select name="productId" defaultValue={v('product_id')}><option value="">Not known</option>{products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    {team.length > 1 && <Field label="Looked after by"><select name="ownerId" defaultValue={v('owner_user_id')}><option value="">Me</option>{team.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
    <Field label="What they need" wide><textarea name="requirement" rows={2} defaultValue={v('requirement')} /></Field><Field label="Notes" wide><textarea name="notes" rows={2} defaultValue={v('notes')} /></Field></>
}
