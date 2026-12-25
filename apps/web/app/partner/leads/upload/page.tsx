import Link from 'next/link'
import { redirect } from 'next/navigation'
import { LeadUpload } from '@/components/lead-sheet.tsx'
import { Head } from '@/components/ui.tsx'
import { me } from '@/lib/api.ts'

export default async function Upload() {
  if (!(await me())!.can.includes('leads')) redirect('/partner')
  return <><Head title="Upload referrals">Up to 100 at a time, with the same checks as one. <Link href="/partner/leads">Back to your referrals</Link>.</Head>
    <section><h2>Your sheet</h2><LeadUpload /></section></>
}
