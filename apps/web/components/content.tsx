import { Field } from './form.tsx'
import { kindName } from './front.tsx'
import type { Row } from '@/lib/api.ts'

export const CONTENT = ['overview', 'deck', 'video', 'use_case', 'success_story', 'comparison', 'pricing_guide', 'objection', 'faq', 'script', 'email', 'social', 'brochure', 'technical']
/** The same fields for new material and for a cleaned version of what a company sent. */
export function ContentFields({ c, kind }: { c?: Row; kind?: boolean }) {
  return <>{kind && <Field label="Type"><select name="kind">{CONTENT.map((k) => <option key={k} value={k}>{kindName(k)}</option>)}</select></Field>}
    <Field label="Title"><input name="title" defaultValue={c?.title} required /></Field><Field label="For one industry only"><input name="industry" defaultValue={c?.industry ?? ''} /></Field>
    <Field label="Text" wide><textarea name="body" rows={5} defaultValue={c?.body ?? ''} /></Field>
    <Field label="Link to a video or page"><input name="link" type="url" placeholder="https://" defaultValue={c?.link ?? ''} /></Field><Field label={c?.file_id ? 'Replace the file' : 'File'} hint="PDF, Office or picture, up to 10 MB"><input type="file" name="file:file" /></Field></>
}
