import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { Bangla } from '@/components/bangla.tsx'
import { Front } from '@/components/front.tsx'
import { Language } from '@/components/language.tsx'
import { lang } from '@/lib/i18n.ts'

export const metadata: Metadata = { title: 'Your orders', robots: { index: false }, referrer: 'no-referrer' }
export default async function Layout({ children }: { children: ReactNode }) { return <Front plain><Language />{(await lang()) === 'bn' && <Bangla />}{children}</Front> }
