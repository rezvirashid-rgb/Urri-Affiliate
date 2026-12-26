import { change } from '@app/domain'
import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'

export interface Figure {
  /** The currency, when a card has a line for each one. */
  key?: string; value: string
  now?: bigint | number; before?: bigint | number
  target?: { done: bigint | number; of: bigint | number; text: string }
}

/** Says in words which way a figure moved, so that neither colour nor the arrow is needed. */
export function Trend({ now, before, than, upIsBad }: { now: bigint | number; before: bigint | number; than: string; upIsBad?: boolean }) {
  const { direction, percent } = change(now, before)
  const Icon = direction === 'up' ? ArrowUp : direction === 'down' ? ArrowDown : ArrowRight
  const tone = direction === 'same' ? '' : (direction === 'up') !== !!upIsBad ? 'up' : 'down'
  const words = direction === 'same' ? `Same as ${than}` : percent === null ? `Nothing ${than}` : `${percent}% ${direction === 'up' ? 'more' : 'less'} than ${than}`
  return <small className={`trend ${tone}`}><Icon aria-hidden="true" />{words}</small>
}

/** One headline figure: what it is, how it moved, how far to the target, and where the records are. */
export function Kpi({ label, figures, than, href, hint, upIsBad }: { label: string; figures: Figure[]; than?: string; href?: string; hint?: ReactNode; upIsBad?: boolean }) {
  return <section className="kpi">
    <h2>{href ? <Link href={href}>{label}</Link> : label}</h2>
    {figures.length === 0 && <p className="figure">0</p>}
    {figures.map((f, i) => <div key={f.key ?? i}>
      <p className="figure">{f.value}</p>
      {than && f.now !== undefined && f.before !== undefined && <Trend now={f.now} before={f.before} than={than} upIsBad={upIsBad} />}
      {f.target && <label className="goal"><progress max={Number(f.target.of)} value={Math.max(0, Math.min(Number(f.target.done), Number(f.target.of)))} /><small>{f.target.text}</small></label>}
    </div>)}
    {hint && <small className="hint">{hint}</small>}
  </section>
}
export const Kpis = ({ children }: { children: ReactNode }) => <div className="kpis">{children}</div>
