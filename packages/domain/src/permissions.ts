import type { Actor } from './workflow.ts'

/** What a person inside a partner or customer account may do. Platform staff use their own roles. */
export const ACTIONS = ['team', 'account', 'catalogue', 'leads', 'deals', 'delivery', 'support', 'money', 'insights'] as const
export type Action = (typeof ACTIONS)[number]

export const ORG_ROLES: Record<Actor | 'customer', Record<string, { label: string; can: readonly Action[] }>> = {
  platform: {
    admin: { label: 'Admin', can: ACTIONS }, coordinator: { label: 'Coordinator', can: ['catalogue', 'leads', 'deals', 'delivery', 'support', 'insights'] },
    finance: { label: 'Finance', can: ['catalogue', 'leads', 'deals', 'delivery', 'support', 'money', 'insights'] },
  },
  partner: {
    admin: { label: 'Admin', can: ACTIONS }, sales: { label: 'Salesperson', can: ['catalogue', 'leads', 'deals', 'support'] }, finance: { label: 'Finance', can: ['money', 'insights'] },
  },
  customer: { admin: { label: 'Admin', can: ['team', 'account'] }, member: { label: 'Colleague', can: [] } },
}
export const roleCan = (kind: Actor | 'customer', role: string, action: Action): boolean => ORG_ROLES[kind][role]?.can.includes(action) ?? false
