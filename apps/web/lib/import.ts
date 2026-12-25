'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { api } from './api.ts'

export interface ImportResult { error?: string; saved?: boolean; rows?: Array<{ line: number; name: string; supplier: string; cost: string; price: string; currency: string; errors: string[] }> }
export async function checkImport(table: string, save: boolean): Promise<ImportResult> {
  const r = await api('/desk/import', { method: 'POST', body: { table, save } }).catch(() => null)
  if (!r) return { error: 'The server cannot be reached. Try again in a moment.' }
  if (r.status === 401) redirect('/login')
  const body = await r.json()
  if (!r.ok) return { error: String(body.message) }
  if (body.saved) revalidatePath('/', 'layout')
  return body
}
