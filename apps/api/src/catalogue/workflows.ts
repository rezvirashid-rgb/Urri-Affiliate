import type { Tx } from '@app/db'
import { WORKFLOW_TEMPLATES, type Workflow } from '@app/domain'
import { RuleError } from '../shared/core.ts'

/** A built-in or custom sales process. */
export async function workflowNamed(tx: Tx, key: string): Promise<{ name: string; stages: Workflow }> {
  const own = WORKFLOW_TEMPLATES[key] ?? (await tx.row(`SELECT name, stages FROM core.workflow_templates WHERE key = $1`, [key])) as { name: string; stages: Workflow } | undefined
  if (!own) throw new RuleError('Unknown sales process')
  return own
}
