/** Printed above every message we email, so everything below it can be cut from the answer. */
export const ANSWER_ABOVE = '--- Write your answer above this line ---'

/** The new text of an email answer, without the quoted earlier messages and the signature. */
export function newText(body: string): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  const starts = [
    (l: string) => l.includes(ANSWER_ABOVE),
    (l: string) => /^-- $/.test(l),
    (l: string) => /^[-_ ]{2,}\s*(original message|forwarded message)/i.test(l) || /^_{10,}$/.test(l),
    (l: string, i: number) => /^from: .+@/i.test(l) && /^(sent|date|to|subject):/im.test(lines.slice(i + 1, i + 5).join('\n')),
    // "On Monday, Ana wrote:" may run over two lines.
    (l: string, i: number) => /^on .+/i.test(l) && /wrote:\s*$/i.test(`${l} ${/wrote:\s*$/i.test(l) ? '' : lines[i + 1] ?? ''}`.trimEnd()),
  ]
  let end = lines.findIndex((l, i) => starts.some((s) => s(l, i)))
  if (end < 0) end = lines.length
  const kept = lines.slice(0, end)
  const last = () => (kept.at(-1) ?? '').trim()
  while (kept.length && (last() === '' || last().startsWith('>'))) kept.pop()
  // The line that introduces a quote in another language: the mail program put it right above our line.
  if (end < lines.length && kept.length > 1 && /[:：]$/.test(last()) && /[@<]|\d{4}/.test(last())) { kept.pop(); while (kept.length && last() === '') kept.pop() }
  return kept.join('\n').trim()
}

export interface MailChecks { dmarc: 'pass' | 'fail' | 'none'; dkimDomain?: string }
/** True when the mail server proved that the visible sender's domain really sent the message. */
export function senderProven(from: string, checks: MailChecks): boolean {
  if (checks.dmarc !== 'none') return checks.dmarc === 'pass'
  // Without a policy, the domain itself (or one above it) must have signed.
  const domain = from.split('@').pop()!.toLowerCase(), signed = checks.dkimDomain?.toLowerCase()
  return !!signed && signed.includes('.') && (domain === signed || domain.endsWith(`.${signed}`))
}
