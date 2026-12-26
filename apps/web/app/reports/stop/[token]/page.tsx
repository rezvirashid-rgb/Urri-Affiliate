import { Form } from '@/components/form.tsx'
import { Head } from '@/components/ui.tsx'

/** A button, not the link itself, stops the report: mail scanners open links. */
export default async function Stop({ params }: { params: Promise<{ token: string }> }) {
  return <main className="page"><Head title="Stop these emails">Your other emails are not affected.</Head>
    <Form to={{ path: `/public/report-stop/${encodeURIComponent((await params).token)}`, done: 'Stopped. You will not get this report again.' }} submit="Stop this report" /></main>
}
