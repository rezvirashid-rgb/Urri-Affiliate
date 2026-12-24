import type { ReactNode } from 'react'
import { Shell } from '@/components/ui.tsx'
export default function Layout({ children }: { children: ReactNode }) { return <Shell kind="partner">{children}</Shell> }
