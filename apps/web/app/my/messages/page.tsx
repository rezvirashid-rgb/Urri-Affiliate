import Link from 'next/link'
import { Head, Inbox } from '@/components/ui.tsx'
import { Write } from '@/components/portal.tsx'
import { load, PLATFORM } from '@/lib/api.ts'

export default async function Messages() {
  const { conversations, deals } = await load('/portal/me')
  return <><Head title="Messages">Your talks with {PLATFORM} and your advisor. You can also answer our emails.</Head>
    {deals.length > 0 ? <Write api="/portal/me" here="/my" deals={deals} /> : <p><Link href="/my/ask">Ask about a product</Link></p>}
    <Inbox items={conversations} base="/my/messages" empty="No messages yet." note={(c) => (c.partner_name ? `With ${c.partner_name}` : `With ${PLATFORM}`)} /></>
}
