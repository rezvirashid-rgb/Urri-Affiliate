import type { Metadata } from 'next'
import { freeTimes, kindName, Meeting } from '@/components/booking.tsx'
import { Front } from '@/components/front.tsx'
import { Head } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

/** Opened from the email. Whoever has the link may move or cancel this one meeting. */
export const metadata: Metadata = { title: 'Your meeting', robots: { index: false }, referrer: 'no-referrer' }
export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const api = `/public/meetings/${encodeURIComponent((await params).key)}`, [m, kinds] = await Promise.all([load(api), freeTimes()])
  return <Front><Head title={m.product_name ?? kindName(m.kind)}>{`${kindName(m.kind)}, ${m.ref}. Keep this address private: whoever has it can move or cancel the meeting.`}</Head><ul className="review"><li><Meeting m={m} title={kindName(m.kind)} api={api} calendar={`${api}/calendar`} kinds={kinds} /></li></ul></Front>
}
