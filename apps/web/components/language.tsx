import { setLanguage } from '@/lib/actions.ts'
import { lang } from '@/lib/i18n.ts'

/** English or Bangla, for customers. The page is put into Bangla as it is shown. */
export async function Language() {
  const now = await lang()
  return <form action={setLanguage} className="switcher" aria-label="Language">{([['en', 'English'], ['bn', 'বাংলা']] as const).map(([v, label]) => <button key={v} name="lang" value={v} lang={v} translate="no" aria-pressed={now === v}>{label}</button>)}</form>
}
