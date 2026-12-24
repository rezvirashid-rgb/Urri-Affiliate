/** Every custom stage maps to one of these, so reports and rules work across all industries. */
export const STAGE_TYPES = ['open', 'qualified', 'demo', 'proposal', 'negotiation', 'won', 'lost'] as const
export type StageType = (typeof STAGE_TYPES)[number]

export interface Stage {
  key: string
  label: string
  type: StageType
  /** Facts that must be recorded to enter this stage. */
  requires: Array<{ key: string; label: string; input: 'text' | 'date' }>
}
export type Workflow = Stage[]
export type SalesControl = 'shared' | 'partner_led' | 'supplier_led'
export type Actor = 'platform' | 'partner' | 'supplier'

const field = (key: string, label: string, input: 'text' | 'date' = 'text') => ({ key, label, input })
const won: Stage = { key: 'won', label: 'Won', type: 'won', requires: [] }
const lost: Stage = { key: 'lost', label: 'Lost', type: 'lost', requires: [field('reason', 'Reason')] }

export const WORKFLOW_TEMPLATES: Record<string, { name: string; stages: Workflow }> = {
  subscription: {
    name: 'Subscription',
    stages: [
      { key: 'contacted', label: 'Contact established', type: 'open', requires: [] },
      { key: 'qualified', label: 'Qualified', type: 'qualified', requires: [field('need', 'Need and budget')] },
      { key: 'demo_done', label: 'Demo completed', type: 'demo', requires: [field('demoDate', 'Demo date', 'date'), field('outcome', 'Outcome')] },
      { key: 'proposal', label: 'Proposal sent', type: 'proposal', requires: [] },
      { key: 'negotiation', label: 'Negotiation', type: 'negotiation', requires: [] },
      won, lost,
    ],
  },
  project: {
    name: 'Project or service',
    stages: [
      { key: 'contacted', label: 'Contact established', type: 'open', requires: [] },
      { key: 'scoped', label: 'Scope agreed', type: 'qualified', requires: [field('scope', 'Scope summary')] },
      { key: 'proposal', label: 'Proposal sent', type: 'proposal', requires: [] },
      { key: 'negotiation', label: 'Negotiation', type: 'negotiation', requires: [] },
      won, lost,
    ],
  },
  goods: {
    name: 'Physical goods',
    stages: [
      { key: 'contacted', label: 'Enquiry received', type: 'open', requires: [] },
      { key: 'specified', label: 'Specification confirmed', type: 'qualified', requires: [field('spec', 'Quantity and specification')] },
      { key: 'quoted', label: 'Quoted', type: 'proposal', requires: [] },
      won, lost,
    ],
  },
  referral: {
    name: 'Simple referral',
    stages: [{ key: 'contacted', label: 'Introduced', type: 'open', requires: [] }, won, lost],
  },
}

/** Builds a workflow from a form: open steps in order, then won and lost, which every workflow has. */
export function buildWorkflow(steps: Array<{ label: string; type: StageType; requires: string[] }>): { stages: Workflow; errors: string[] } {
  const errors: string[] = []
  const keyOf = (label: string) => label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
  if (steps.length === 0) errors.push('Add at least one step')
  if (steps[0] && steps[0].type !== 'open') errors.push('The first step must be an opening step')
  const order = STAGE_TYPES.slice(0, 5) as readonly StageType[]
  steps.forEach((s, i) => {
    if (!order.includes(s.type)) errors.push(`${s.label}: won and lost are added for you`)
    if (i > 0 && order.indexOf(s.type) < order.indexOf(steps[i - 1]!.type)) errors.push(`${s.label}: this type comes earlier in a sale`)
    if (!keyOf(s.label)) errors.push('Give each step a name in Latin letters')
  })
  const stages: Workflow = steps.map((s) => ({ key: keyOf(s.label), label: s.label, type: s.type, requires: s.requires.map((r) => field(keyOf(r) || 'detail', r, /\bdate\b/i.test(r) ? 'date' : 'text')) }))
  if (new Set([...stages.map((s) => s.key), 'won', 'lost']).size !== stages.length + 2) errors.push('Each step needs its own name')
  return { stages: [...stages, won, lost], errors: [...new Set(errors)] }
}

export function checkStageMove(input: {
  workflow: Workflow
  fromKey: string
  toKey: string
  actor: Actor
  control: SalesControl
  evidence: Record<string, string>
  /** The platform may skip a required fact, giving a reason that is kept. */
  exceptionReason?: string
}): { ok: true; stage: Stage } | { ok: false; error: string } {
  const from = input.workflow.find((s) => s.key === input.fromKey)
  const to = input.workflow.find((s) => s.key === input.toKey)
  if (!from || !to) return { ok: false, error: 'Unknown stage' }
  if (from.type === 'won' || from.type === 'lost') return { ok: false, error: 'This deal is closed' }
  if (from.key === to.key) return { ok: false, error: 'The deal is already at this stage' }
  if (to.type === 'won' && input.actor !== 'platform') return { ok: false, error: 'Only the platform can confirm a win, by creating the order' }
  if (input.actor === 'partner' && input.control === 'supplier_led') return { ok: false, error: 'The product team moves this deal' }
  if (input.actor === 'supplier' && input.control === 'partner_led') return { ok: false, error: 'The partner moves this deal' }
  const missing = to.requires.filter((r) => !input.evidence[r.key]?.trim())
  if (missing.length && !(input.actor === 'platform' && input.exceptionReason)) return { ok: false, error: `Record first: ${missing.map((m) => m.label).join(', ')}` }
  return { ok: true, stage: to }
}
