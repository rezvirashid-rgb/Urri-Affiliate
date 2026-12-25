'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { api } from './api.ts'

export interface InviteList { error?: string; sent?: number; rows?: Array<{ line: number; email: string; role: string; errors: string[] }> }
export async function checkInvites(sheet: string, send: boolean): Promise<InviteList> {
  const r = await api('/account/team/invite-list', { method: 'POST', body: { sheet, send } }).catch(() => null)
  if (!r) return { error: 'The server cannot be reached. Try again in a moment.' }
  if (r.status === 401) redirect('/login')
  const body = await r.json()
  if (!r.ok) return { error: String(body.message) }
  if (body.sent) revalidatePath('/', 'layout')
  return body
}

export async function readExcel(data: string): Promise<{ sheet?: string; error?: string }> {
  const r = await api('/account/excel', { method: 'POST', body: { data } }).catch(() => null)
  if (!r) return { error: 'The server cannot be reached. Try again in a moment.' }
  if (r.status === 401) redirect('/login')
  const body = await r.json()
  return r.ok ? body : { error: String(body.message) }
}
