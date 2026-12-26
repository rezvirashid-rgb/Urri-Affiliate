'use client'
import { type ReactNode, useRef, useState } from 'react'

/** One form shown a step at a time. Nothing is sent until the last step, and going back keeps what was typed. */
export function Steps({ steps, onStep, start = 0 }: { steps: Array<{ title: string; body: ReactNode }>; onStep?: (at: number) => void; start?: number }) {
  const [at, setAt] = useState(start), box = useRef<HTMLDivElement>(null)
  const now = Math.min(at, steps.length - 1)
  const go = (to: number) => { setAt(to); onStep?.(to) }
  const next = () => {
    const fields = box.current!.querySelectorAll<HTMLInputElement>(`[data-step="${now}"] :is(input, select, textarea)`)
    if ([...fields].every((f) => f.reportValidity())) go(now + 1)
  }
  return <div ref={box} className="wide">
    <p className="step-count" aria-live="polite">Step {now + 1} of {steps.length}: <strong>{steps[now]!.title}</strong></p>
    {steps.map((s, i) => <fieldset key={s.title} data-step={i} className="form step" hidden={i !== now} aria-label={s.title}>{s.body}</fieldset>)}
    <div className="form-end">
      {now > 0 && <button type="button" className="button quiet" onClick={() => go(now - 1)}>Back</button>}
      {now < steps.length - 1 && <button type="button" className="button" onClick={next}>Continue</button>}
    </div>
  </div>
}
