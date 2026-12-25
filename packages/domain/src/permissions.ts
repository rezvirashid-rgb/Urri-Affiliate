import type { Actor } from './workflow.ts'

/** What a person inside a partner or customer account may do. Platform staff use their own roles. */
export const ACTIONS = ['team', 'account', 'catalogue', 'leads', 'deals', 'delivery', 'support', 'money', 'pay', 'approve', 'insights', 'referrals'] as const
export type Action = (typeof ACTIONS)[number]

export const ORG_ROLES: Record<Actor | 'customer', Record<string, { label: string; can: readonly Action[] }>> = {
  platform: {
    admin: { label: 'Admin', can: ACTIONS }, coordinator: { label: 'Coordinator', can: ['catalogue', 'leads', 'deals', 'delivery', 'support', 'insights', 'referrals'] },
    finance: { label: 'Finance', can: ['catalogue', 'leads', 'deals', 'delivery', 'support', 'money', 'pay', 'approve', 'insights', 'referrals'] },
  },
  partner: {
    owner: { label: 'Owner', can: ACTIONS }, admin: { label: 'Admin', can: ACTIONS },
    leader: { label: 'Team leader', can: ['catalogue', 'leads', 'deals', 'support', 'insights', 'referrals'] }, member: { label: 'Team member', can: ['catalogue', 'leads', 'deals', 'support', 'referrals'] },
    finance: { label: 'Finance', can: ['money', 'pay', 'insights'] }, viewer: { label: 'Viewer', can: ['insights', 'referrals'] },
  },
  customer: { admin: { label: 'Admin', can: ['team', 'account'] }, member: { label: 'Colleague', can: [] } },
}
export const roleCan = (kind: Actor | 'customer', role: string, action: Action): boolean => ORG_ROLES[kind][role]?.can.includes(action) ?? false

export interface Exceptions { custom?: readonly string[] | null; granted?: readonly string[]; removed?: readonly string[] }
/** What one person may do: their role or custom role, plus what was added for them, less what was taken away. An owner is never restricted. */
export function effective(kind: Actor | 'customer', role: string, e: Exceptions = {}): Action[] {
  if (role === 'owner') return [...ACTIONS]
  const base: readonly string[] = e.custom ?? ORG_ROLES[kind][role]?.can ?? []
  return ACTIONS.filter((a) => !e.removed?.includes(a) && (base.includes(a) || !!e.granted?.includes(a)))
}
