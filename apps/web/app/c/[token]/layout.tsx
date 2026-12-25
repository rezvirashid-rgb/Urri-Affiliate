import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { Front } from '@/components/front.tsx'

export const metadata: Metadata = { title: 'Your orders', robots: { index: false }, referrer: 'no-referrer' }
export default function Layout({ children }: { children: ReactNode }) { return <Front plain>{children}</Front> }
