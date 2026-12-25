import { redirect } from 'next/navigation'
import { Head, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

const when = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'

export default async function History() {
  if (!(await me())!.can.includes('team')) redirect('/partner')
  const rows = await load<Row[]>('/account/team/history')
  return <><Head title="Team history">Who changed people, roles and lead ownership, and when. Nothing here can be edited.</Head>
    <Table cols={['When', 'By', 'What', 'About', 'Before', 'After']} empty="No changes yet." keys={rows.map((r) => r.id)} rows={rows.map((r) => [when(r.at), r.by ?? '', r.summary, r.about ?? '', r.before ?? '', r.after ?? ''])} /></>
}
