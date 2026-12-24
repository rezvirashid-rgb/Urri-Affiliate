'use client'
import { type ReactNode, startTransition, useActionState, useEffect, useRef } from 'react'
import { type FormState, send, signIn, type Target } from '@/lib/actions.ts'

type Props = { children?: ReactNode; submit: string; quiet?: boolean; danger?: boolean; className?: string } & ({ to: Target; auth?: never } | { auth: '/auth/login' | '/auth/register'; to?: never })

/** Submits to the API, keeps what was typed if it is refused, and says what happened. */
export function Form({ children, submit, quiet, danger, className, ...rest }: Props) {
  const ref = useRef<HTMLFormElement>(null)
  const action = rest.auth ? signIn.bind(null, rest.auth) : send.bind(null, rest.to!)
  const [state, run, pending] = useActionState<FormState, FormData>(action, {})
  useEffect(() => { if (state.done) ref.current?.reset() }, [state])
  return (
    <form ref={ref} className={`form ${className ?? ''}`} onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); startTransition(() => run(data)) }}>
      {children}
      <div className="form-end">
        <button className={quiet ? 'button quiet' : danger ? 'button danger' : 'button'} disabled={pending}>{pending ? 'Working…' : submit}</button>
        <p role="status" className={state.error ? 'said error' : 'said'}>{state.error ?? state.done}</p>
      </div>
      {state.link && <p className="link-out">Customer page, shown once: <a href={state.link}>{state.link.slice(0, 24)}…</a></p>}
    </form>
  )
}

export function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return <div className={wide ? 'field wide' : 'field'}><label><span>{label}</span>{children}</label>{hint && <small>{hint}</small>}</div>
}

/** A small form tucked behind its own button. */
export function Open({ label, children }: { label: string; children: ReactNode }) {
  return <details className="open"><summary>{label}</summary><div>{children}</div></details>
}
