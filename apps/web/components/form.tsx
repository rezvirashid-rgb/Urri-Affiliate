'use client'
import { isValidElement, type ReactNode, startTransition, useActionState, useEffect, useRef, useState } from 'react'
import { SheetFile } from './sheet-file.tsx'
import { useClosed } from './closed.tsx'
import { toast } from './toast.tsx'
import { type FormState, send, type SignIn, signIn, type Target } from '@/lib/actions.ts'

type Props = { children?: ReactNode; submit: string; /** Leaves the fields as they are after saving. */ keep?: boolean; quiet?: boolean; danger?: boolean; className?: string; linkLabel?: string; /** What a destructive button will do, asked before it runs. */ confirm?: string } & ({ to: Target; auth?: never } | { auth: SignIn; to?: never })

/** Submits to the API, keeps what was typed if it is refused, and says what happened. */
export function Form({ children, submit, keep, quiet, danger, className, linkLabel = 'Customer page, shown once', confirm, ...rest }: Props) {
  const closed = useClosed()
  const ref = useRef<HTMLFormElement>(null)
  const action = rest.auth ? signIn.bind(null, rest.auth) : send.bind(null, rest.to!)
  const [state, run, pending] = useActionState<FormState, FormData>(action, {})
  const dialog = useRef<HTMLDialogElement>(null), held = useRef<FormData>(null)
  useEffect(() => {
    if (!state.done || state.text) return
    if (!keep) ref.current?.reset()
    // Inside a side panel, a finished job closes the panel. A link or a secret stays until it has been copied.
    const panel = ref.current?.closest<HTMLDetailsElement>('details.panel')
    if (panel && !state.link && !state.secret) { panel.open = false; toast(state.done); setTold(state) }
  }, [state, keep])
  // A refusal that names a field ("price: Required") is also said at that field, which takes the focus.
  useEffect(() => (ref.current && state.error ? pointAt(ref.current, state.error) : undefined), [state])
  // Leaving a long form with something typed and not sent asks first. A search box or a two-line form does not.
  const [typed, setTyped] = useState(false)
  useEffect(() => { if (state.done) setTyped(false) }, [state])
  useEffect(() => (typed && ref.current && ref.current.querySelectorAll('input:not([type=hidden]), select, textarea').length >= LONG ? guard() : undefined), [typed])
  /** An answer already said by the message at the bottom is not repeated in the closed panel. */
  const [told, setTold] = useState<FormState>()
  const go = (data: FormData) => startTransition(() => run(data))
  if (closed(rest.to)) return null
  return (
    <form ref={ref} className={`form ${className ?? ''}`} onInput={() => setTyped(true)} onSubmit={(e) => { e.preventDefault(); if (pending) return; const data = new FormData(e.currentTarget); if (danger) { held.current = data; dialog.current?.showModal() } else go(data) }}>
      {children}
      {state.needCode && <Field label="Code from your authenticator app" hint="Or one of your backup codes" wide><input name="code" inputMode="text" autoComplete="one-time-code" required autoFocus /></Field>}
      <div className="form-end">
        <button className={quiet ? 'button quiet' : danger ? 'button danger' : 'button'} disabled={pending}>{pending ? 'Working…' : submit}</button>
        <p role="status" className={state.error ? 'said error' : 'said'}>{state.error ?? (told === state ? '' : state.done)}</p>
      </div>
      {state.link && <p className="link-out">{linkLabel}: <a href={state.link}>{state.link.replace(/^https?:\/\//, '').slice(0, 44)}…</a> <Copy text={state.link} /></p>}
      {state.secret && <p className="link-out"><code>{state.secret}</code> <Copy text={state.secret} /></p>}
      {state.text && <div className="draft"><p>{state.text}</p><Copy text={state.text} /></div>}
      {danger && <dialog ref={dialog} aria-label={`Confirm: ${submit}`}><h3>{submit}?</h3><p>{confirm ?? 'This changes records that other people rely on. Check that you chose the right one.'}</p>
        <div className="form-end"><button type="button" className="button danger" onClick={() => { dialog.current?.close(); if (held.current) go(held.current) }}>Yes, {submit.charAt(0).toLowerCase() + submit.slice(1)}</button><button type="button" className="button quiet" onClick={() => dialog.current?.close()}>Go back</button></div></dialog>}
    </form>
  )
}

const LONG = 5
/** Marks each named field and puts its reason beside it, until it is changed. Returns how to take that away. */
function pointAt(form: HTMLFormElement, error: string) {
  const marks: Array<() => void> = []
  for (const part of error.replace(/ Reference [0-9a-f]+\.$/, '').split('; ')) {
    const [, name, reason] = /^([A-Za-z]\w*)(?:\.[\w.]+)?: (.+)$/.exec(part) ?? []
    const input = name && form.querySelector<HTMLElement>(`[name="${name}"], [name^="${name}:"]`), field = input && input.closest('.field')
    if (!input || !field) continue
    const note = Object.assign(document.createElement('small'), { className: 'field-error', textContent: reason, id: `error-${name}-${marks.length}` })
    field.append(note)
    input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', note.id)
    const clear = () => { note.remove(); input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby') }
    input.addEventListener('input', clear, { once: true })
    if (!marks.length) input.focus()
    marks.push(clear)
  }
  return () => marks.forEach((clear) => clear())
}

/** Asks before the page is left, by closing it or by following a link. */
function guard() {
  const unload = (e: BeforeUnloadEvent) => e.preventDefault()
  const follow = (e: MouseEvent) => {
    const link = (e.target as Element).closest?.('a[href]')
    if (!link || link.getAttribute('href')!.startsWith('#') || link.getAttribute('target') === '_blank' || link.hasAttribute('download') || e.defaultPrevented) return
    if (!window.confirm('Leave this page? What you typed has not been saved.')) { e.preventDefault(); e.stopPropagation() }
  }
  addEventListener('beforeunload', unload); addEventListener('click', follow, true)
  return () => { removeEventListener('beforeunload', unload); removeEventListener('click', follow, true) }
}

export function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return <div className={wide ? 'field wide' : 'field'}><label><span>{label}</span>{children}</label>{hint && <small>{hint}</small>}</div>
}

/** A form behind its own button. It opens in a panel at the side, so the page underneath stays where it was. */
export function Open({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null)
  // A panel whose only form is closed to this person is not offered at all.
  const closed = useClosed(), only = isValidElement<{ to?: Target }>(children) && closed(children.props.to)
  // The title is added once the panel opens, so the words appear only once on the page until then.
  const [shown, setShown] = useState(false)
  const close = () => { ref.current!.open = false; ref.current!.querySelector('summary')!.focus() }
  if (only) return null
  return <details ref={ref} className="open panel" onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) close() }}
    onToggle={() => { setShown(ref.current!.open); if (ref.current!.open) ref.current!.querySelector<HTMLElement>('.sheet-body :is(input:not([type=hidden]), select, textarea, button)')?.focus() }}>
    <summary>{label}</summary>
    <div className="veil" aria-hidden="true" onClick={close} />
    <div className="side" role="dialog" aria-label={shown ? label : undefined}>
      <header>{shown ? <h3>{label}</h3> : <span />}<button type="button" className="button quiet" onClick={close}>Close</button></header>
      <div className="sheet-body">{children}</div></div>
  </details>
}

export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  const copy = () => { const full = text.startsWith('/') ? location.origin + text : text; void navigator.clipboard.writeText(full).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }) }
  return <button type="button" className="plain" onClick={copy}>{done ? 'Copied' : label}</button>
}
export function Print({ label }: { label: string }) { return <button type="button" className="button quiet screen-only" onClick={() => print()}>{label}</button> }

/** Shows the first rows of a repeated group and adds more on request. Hidden rows are not sent. */
export function Repeat({ rows, start = 1, add }: { rows: ReactNode[]; start?: number; add: string }) {
  const [n, setN] = useState(start)
  return <>{rows.slice(0, n)}{n < rows.length && <p className="wide"><button type="button" className="plain" onClick={() => setN(n + 1)}>{add}</button></p>}</>
}

/** Reads one line of a spreadsheet export, including quoted cells. */
function cells(line: string, by: string): string[] {
  const out: string[] = []
  let cell = '', quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (quoted && c === '"' && line[i + 1] === '"') { cell += c; i++ } else if (c === '"') quoted = !quoted
    else if (c === by && !quoted) { out.push(cell.trim()); cell = '' } else cell += c
  }
  return [...out, cell.trim()]
}
/** Lets someone bring a customer list as an Excel or CSV file. The first line names the columns. */
export function SheetInput({ columns }: { columns: Record<string, string[]> }) {
  const [rows, setRows] = useState<Array<Record<string, string>>>([])
  const read = (text: string) => {
    const [head = '', ...lines] = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim())
    const by = head.includes(';') && !head.includes(',') ? ';' : ','
    const keys = cells(head, by).map((h) => Object.keys(columns).find((k) => columns[k]!.includes(h.toLowerCase())))
    setRows(lines.map((l) => Object.fromEntries(cells(l, by).flatMap((v, i) => (keys[i] && v ? [[keys[i], keys[i] === 'country' ? v.toUpperCase() : v]] : [])))))
  }
  return <><SheetFile bare required onText={read} />
    <input type="hidden" name="rows:json" value={JSON.stringify(rows)} />{rows.length > 0 && <small>{rows.length} customers found. First: {rows[0]!.name}, {rows[0]!.country}</small>}</>
}
