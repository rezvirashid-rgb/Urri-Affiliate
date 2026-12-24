'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const path = usePathname()
  const here = path === href || (href.split('/').length > 2 && path.startsWith(`${href}/`))
  return <Link href={href} aria-current={here ? 'page' : undefined}>{children}</Link>
}
