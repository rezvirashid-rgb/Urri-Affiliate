'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { api } from './api.ts'

export interface LeadSheet { error?: string; added?: number; rows?: Array<{ line: number; company: string; errors: string[]; ref?: string }> }
export async function checkLeadSheet(sheet: string, submit: boolean): Promise<LeadSheet> {
  const r = await api('/partner/leads/sheet', { method: 'POST', body: { sheet, submit } }).catch(() => null)
  if (!r) return { error: 'The server cannot be reached. Try again in a moment.' }
  if (r.status === 401) redirect('/login')
  const body = await r.json()
  if (!r.ok) return { error: String(body.message) }
  if (body.added) revalidatePath('/', 'layout')
  return body
}
