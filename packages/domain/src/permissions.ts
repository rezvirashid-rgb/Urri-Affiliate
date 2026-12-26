import type { Actor } from './workflow.ts'

/** What a person inside a partner or customer account may do. Platform staff use their own roles. */
export const ACTIONS = ['team', 'account', 'catalogue', 'leads', 'deals', 'delivery', 'support', 'money', 'pay', 'approve', 'insights', 'referrals'] as const
export type Action = (typeof ACTIONS)[number]

export const ORG_ROLES: Record<Actor | 'customer', Record<string, { label: string; can: readonly Action[] }>> = {
  platform: {
    admin: { label: 'Super admin', can: ACTIONS }, coordinator: { label: 'Operations manager', can: ['catalogue', 'leads', 'deals', 'delivery', 'support', 'insights', 'referrals'] },
    supplier_manager: { label: 'Supplier relationship manager', can: ['catalogue', 'support', 'insights'] }, product_manager: { label: 'Product manager', can: ['catalogue', 'support', 'insights'] },
    compliance: { label: 'Compliance manager', can: ['catalogue', 'leads', 'support', 'insights', 'referrals'] },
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

/** What a specialist on the platform team may change. Everyone on the team can read; other changes need a Super admin, Operations or Finance. */
export const STAFF_AREAS: Record<string, RegExp> = {
  supplier_manager: /^\/desk\/(suppliers(\/[^/]+(\/(files|offers))?)?$|products\/[^/]+\/cost$|import$)/,
  product_manager: /^\/desk\/(products|campaigns|content|courses|qualification|training-report|options|exclusivities|workflows|templates\/|categories|marketing|import)(\/|$)/,
  compliance: /^\/desk\/(organizations\/[^/]+\/(approve|suspend|verification)$|conversions\/|partnerships\/|tickets\/|ticket-messages\/|held\/|files\/|leads\/[^/]+\/(clear-conflict|decision)$|fraud\/|transfers\/)|^\/community\/[^/]+\/status$/,
}
/** Anyone on the team handles their own to-dos and messages. */
export const STAFF_SHARED = /^\/(desk\/(tasks|messages)(\/|$)|community(\/[^/]+\/(answers|accept))?$|insights\/|account\/excel$)/

/** How each permission is named to people. */
export const PERMISSIONS: Record<string, string> = {
  team: 'manage the team', account: 'change the account and payout accounts', catalogue: 'products and sales material', leads: 'leads', deals: 'deals', delivery: 'delivery', support: 'support',
  money: 'see money', pay: 'withdraw and record payments', approve: 'approve share rules', insights: 'results', referrals: 'referrals',
}

/** Whether a staff role may make this change. The server uses it to refuse, and the screens to hide the button. */
export function staffMay(role: string, path: string, roles?: readonly string[]): 'yes' | 'outside_area' | 'needs_role' {
  const area = STAFF_AREAS[role]
  // A specialist's own area is theirs to run, including what otherwise needs an admin.
  if (area?.test(path)) return 'yes'
  if (area && !STAFF_SHARED.test(path)) return 'outside_area'
  return roles && role !== 'admin' && !roles.includes(role) ? 'needs_role' : 'yes'
}
