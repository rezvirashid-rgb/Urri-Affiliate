import { Alerts } from '@/components/alerts.tsx'
import { load } from '@/lib/api.ts'

export async function AlertsSection() { return <Alerts publicKey={(await load('/push/key')).key} /> }
