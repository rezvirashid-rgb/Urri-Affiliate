import type { Row } from '@/lib/api.ts'

/** How the desk reads a message: who wrote it for whom, and what was changed before it went out. */
export const forDesk = (m: Row): Row => ({ ...m, mine: m.sender_kind === 'platform', sender: [m.sender, m.sender_org].filter(Boolean).join(', '), body: m.released_body && m.released_body !== m.body ? `${m.released_body}\n(edited before delivery)` : m.body })
