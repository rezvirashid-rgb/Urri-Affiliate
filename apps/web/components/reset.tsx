import { Field, Form, Open } from './form.tsx'

/** Only a Super admin may do this. The reason is kept with the record. */
export function ResetTwoStep({ id }: { id: string }) {
  return <Open label="Reset two-step"><Form to={{ path: `/desk/users/${id}/two-step/reset`, done: 'Reset. They were told by email and signed out.' }} submit="Reset two-step sign-in" danger confirm="Check first that it is really this person asking.">
    <Field label="How you checked who is asking" wide><input name="reason" required /></Field></Form></Open>
}
