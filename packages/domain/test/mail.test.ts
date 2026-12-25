import { describe, expect, it } from 'vitest'
import { ANSWER_ABOVE, newText, senderProven } from '../src/index.ts'

describe('answers by email', () => {
  it('keeps the new text and drops what was quoted', () => {
    expect(newText(`Yes, Monday is fine.\r\n\r\nAna\r\n\r\nOn Mon, 5 Jan 2026 at 10:00, Platform <hello@p.test> wrote:\r\n> ${ANSWER_ABOVE}\r\n> Old text`)).toBe('Yes, Monday is fine.\n\nAna')
    expect(newText(`Sí, gracias.\n\nEl lun, 5 ene 2026, Platform <hello@p.test> escribió:\n> ${ANSWER_ABOVE}\n> viejo`)).toBe('Sí, gracias.')
    expect(newText('Ok\n\nOn Mon, 5 Jan 2026 at 10:00, Platform\n<hello@p.test> wrote:\n> old')).toBe('Ok')
    expect(newText('Please call.\n\nFrom: Platform <hello@p.test>\nSent: Monday\nTo: Ana\n\nOld')).toBe('Please call.')
    expect(newText('Thanks\n-- \nAna Lee\nDirector')).toBe('Thanks')
  })
  it('does not cut ordinary text', () => {
    const text = 'On Monday we open two shops.\nFrom: Dhaka to Sylhet, by truck.\n\nWe need:\n- stock\n- payroll'
    expect(newText(text)).toBe(text)
    expect(newText(`${ANSWER_ABOVE}\nold`)).toBe('')
  })
  it('believes a sender only with proof from their own domain', () => {
    expect(senderProven('ana@shop.example', { dmarc: 'pass' })).toBe(true)
    expect(senderProven('ana@shop.example', { dmarc: 'fail', dkimDomain: 'shop.example' })).toBe(false)
    expect(senderProven('ana@mail.shop.example', { dmarc: 'none', dkimDomain: 'shop.example' })).toBe(true)
    for (const dkimDomain of [undefined, 'evil.example', 'example', 'p.example', 'evilshop.example']) expect(senderProven('ana@shop.example', { dmarc: 'none', dkimDomain }), dkimDomain).toBe(false)
  })
})
