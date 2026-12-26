import Link from 'next/link'
import { translator } from '@/lib/i18n.ts'

export type Choice = { name: string; label: string; options: Array<[value: string, label: string]> }
export type Params = Record<string, string | undefined>

/** The filters now in force, from the address. Only the names a list knows are kept. */
export const active = (params: Params, choices: Choice[] = []) =>
  Object.fromEntries(['q', ...choices.map((c) => c.name)].flatMap((name) => (params[name]?.trim() ? [[name, params[name]!.trim()]] : []))) as Record<string, string>
/** For lists held whole by the page: does any of these read as what was typed? */
export const matches = (q: string | undefined, ...texts: unknown[]) => !q || texts.join(' ').toLowerCase().includes(q.toLowerCase())
/** What an empty list says, with the way back to everything when it is the filters that emptied it. */
export const nothing = (on: Record<string, string>, path: string, otherwise: string) =>
  Object.keys(on).length === 0 ? otherwise : <>Nothing matches these filters. <Link href={path}>Clear filters</Link></>

/** Search and choices for a list. They are kept in the address, so a filtered list can be bookmarked and sent. */
export async function Filters({ path, on, choices = [], search = 'Search' }: { path: string; on: Record<string, string>; choices?: Choice[]; search?: string }) {
  const t = await translator(), names = Object.entries(on)
  const without = (name: string) => { const rest = new URLSearchParams(names.filter(([n]) => n !== name)).toString(); return rest ? `${path}?${rest}` : path }
  return <div className="filter-bar">
    <form className="filters" action={path} role="search" key={JSON.stringify(on)}>
      <label>{t(search)}<input type="search" name="q" defaultValue={on.q ?? ''} maxLength={100} /></label>
      {choices.map((c) => <label key={c.name}>{t(c.label)}<select name={c.name} defaultValue={on[c.name] ?? ''}><option value="">{t('All')}</option>{c.options.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>)}
      <button className="button quiet">{t('Show')}</button>
    </form>
    {names.length > 0 && <ul className="chips" aria-label={t('Filters in use')}>{names.map(([name, value]) => {
      const c = choices.find((x) => x.name === name), shown = c ? `${c.label}: ${c.options.find(([v]) => v === value)?.[1] ?? value}` : `"${value}"`
      return <li key={name}><Link href={without(name)} aria-label={`Remove filter ${shown}`}>{shown} <span aria-hidden="true">×</span></Link></li>
    })}<li><Link href={path}>{t('Clear filters')}</Link></li></ul>}
  </div>
}
