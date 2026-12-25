import { Form } from './form.tsx'

export interface Way { id: string; label: string }
/** One button for each gateway that is switched on for this invoice’s currency. */
export const PayWays = ({ ways, path, back }: { ways: Way[]; path: string; back: string }) => <div className="row">{ways.map((w) => <Form key={w.id} to={{ path, done: 'Opening the payment page' }} submit={w.label}>
  <input type="hidden" name="way" value={w.id} /><input type="hidden" name="back" value={back} /></Form>)}</div>
export const PayResult = ({ result }: { result?: string }) => result === 'received' ? <p className="notice" role="status">Thank you. Your payment has been received.</p>
  : result === 'not_paid' ? <p className="notice" role="status">The payment was not completed. You can try again. If money left your account, it will show here within a few minutes.</p> : null
