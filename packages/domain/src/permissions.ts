import type { Actor } from './workflow.ts'

/** What a person inside a partner or company account may do. Platform staff use their own roles. */
export const ACTIONS = ['team', 'account', 'catalogue', 'leads', 'deals', 'delivery', 'support', 'money', 'insights'] as const
export type Action = (typeof ACTIONS)[number]

export const ORG_ROLES: Record<Actor, Record<string, { label: string; can: readonly Action[] }>> = {
  platform: {
    admin: { label: 'Admin', can: ACTIONS }, coordinator: { label: 'Coordinator', can: ['catalogue', 'leads', 'deals', 'delivery', 'support', 'insights'] },
    finance: { label: 'Finance', can: ['catalogue', 'leads', 'deals', 'delivery', 'support', 'money', 'insights'] },
  },
  partner: {
    admin: { label: 'Admin', can: ACTIONS }, sales: { label: 'Salesperson', can: ['catalogue', 'leads', 'deals', 'support'] }, finance: { label: 'Finance', can: ['money', 'insights'] },
  },
  supplier: {
    admin: { label: 'Company admin', can: ACTIONS }, product_manager: { label: 'Product manager', can: ['catalogue', 'insights', 'support'] }, marketing: { label: 'Marketing manager', can: ['catalogue'] },
    sales_manager: { label: 'Sales manager', can: ['leads', 'deals', 'delivery', 'support', 'insights'] }, sales: { label: 'Sales executive', can: ['leads', 'deals'] },
    presales: { label: 'Presales engineer', can: ['deals'] }, success: { label: 'Customer success', can: ['deals', 'delivery', 'support'] }, finance: { label: 'Finance manager', can: ['money', 'insights'] },
  },
}
export const roleCan = (kind: Actor, role: string, action: Action): boolean => ORG_ROLES[kind][role]?.can.includes(action) ?? false
