import { Profile } from '@/components/office.tsx'
import { MyTransfer } from '@/components/transfers.tsx'
import { setLanguage } from '@/lib/actions.ts'
import { lang } from '@/lib/i18n.ts'
export default async function Page() {
  const now = await lang()
  return <><Profile />
    <section><h2>Language / ভাষা</h2><p className="muted">Partner pages and your emails are in Bangla. What people have typed stays as they wrote it.</p>
      <form action={setLanguage} className="switcher" aria-label="Language">{([['en', 'English'], ['bn', 'বাংলা']] as const).map(([v, label]) => <button key={v} name="lang" value={v} lang={v} aria-pressed={now === v}>{label}</button>)}</form></section>
    <MyTransfer /></>
}
