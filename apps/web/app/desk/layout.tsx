import type { ReactNode } from 'react'
import { ClosedToMe } from '@/components/closed.tsx'
import { Shell } from '@/components/ui.tsx'
import { load, me } from '@/lib/api.ts'

export default async function Layout({ children }: { children: ReactNode }) {
  const closed = (await me())?.kind === 'platform' ? await load<string[]>('/desk/closed') : []
  return <Shell kind="platform"><ClosedToMe list={closed}>{children}</ClosedToMe></Shell>
}
