'use client'
import { BarChart3, Bell, Boxes, CalendarCheck, Home, LayoutGrid, LifeBuoy, type LucideIcon, Megaphone, Menu, MessageSquare, Settings, SlidersHorizontal, ShieldCheck, ShoppingBag, UserRound, Users, Wallet, Building2, HandCoins } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { type ReactNode, useEffect, useRef } from 'react'

const ICONS = { home: Home, products: ShoppingBag, promote: Megaphone, referrals: HandCoins, planner: CalendarCheck, messages: MessageSquare, earnings: Wallet, reports: BarChart3, team: Users,
  approvals: ShieldCheck, catalogue: Boxes, sales: LayoutGrid, customers: Building2, inbox: MessageSquare, finance: Wallet, settings: SlidersHorizontal, ask: LifeBuoy, company: Building2 } satisfies Record<string, LucideIcon>

/** One item of the main menu. Its pages show as tabs once someone is inside it. */
export interface Section { label: string; icon: keyof typeof ICONS; tabs: Array<{ href: string; label: string }>; /** Other addresses that belong here. */ also?: string[] }

/** How much of the address a page takes up, or nothing when it is elsewhere. A home page only matches itself. */
const fit = (path: string, href: string) => (path === href ? href.length : href.split('/').length > 2 && path.startsWith(`${href}/`) ? href.length : 0)
function useCurrent(sections: Section[]) {
  const path = usePathname()
  let best: { section?: Section; href?: string; length: number } = { length: 0 }
  for (const section of sections) for (const [href, own] of [...section.tabs.map((t) => [t.href, t.href] as const), ...(section.also ?? []).map((a) => [a, section.tabs[0]!.href] as const)]) {
    const length = fit(path, href)
    if (length > best.length) best = { section, href: own, length }
  }
  return { ...best, path }
}

function Entry({ section, on }: { section: Section; on: boolean }) {
  const Icon = ICONS[section.icon]
  return <Link href={section.tabs[0]!.href} aria-current={on ? 'page' : undefined}><Icon aria-hidden="true" /><span>{section.label}</span></Link>
}

export function SideNav({ sections }: { sections: Section[] }) {
  const { section: here } = useCurrent(sections)
  return <nav aria-label="Main">{sections.map((s) => <Entry key={s.label} section={s} on={s === here} />)}</nav>
}

/** On a phone the four most used items sit at the bottom, and the rest open from More. */
export function BottomNav({ sections, more: label, children }: { sections: Section[]; more: string; children: ReactNode }) {
  const { section: here, path } = useCurrent(sections), more = useRef<HTMLDetailsElement>(null)
  useEffect(() => { if (more.current) more.current.open = false }, [path])
  const first = sections.slice(0, 4), rest = sections.slice(4)
  return <nav className="bottom" aria-label="Main, short">{first.map((s) => <Entry key={s.label} section={s} on={s === here} />)}
    <details ref={more}><summary aria-current={here && rest.includes(here) ? 'page' : undefined}><Menu aria-hidden="true" /><span>{label}</span></summary>
      <div className="sheet">{rest.map((s) => <Entry key={s.label} section={s} on={s === here} />)}{children}</div></details>
  </nav>
}

export function Tabs({ sections }: { sections: Section[] }) {
  const { section, href } = useCurrent(sections)
  if (!section || section.tabs.length < 2) return null
  return <nav className="tabs" aria-label={section.label}>{section.tabs.map((t) => <Link key={t.href} href={t.href} aria-current={t.href === href ? 'page' : undefined}>{t.label}</Link>)}</nav>
}

export function TopLink({ href, label, icon, count }: { href: string; label: string; icon: 'bell' | 'help' | 'settings' | 'account'; count?: number }) {
  const path = usePathname(), Icon = { bell: Bell, help: LifeBuoy, settings: Settings, account: UserRound }[icon]
  return <Link href={href} className="top-link" aria-current={fit(path, href) ? 'page' : undefined}><Icon aria-hidden="true" /><span>{label}</span>{!!count && <b>{count > 99 ? '99+' : count}<span className="sr"> new</span></b>}</Link>
}
