import { type ArgumentsHost, Logger, NotFoundException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'
import { ErrorFilter } from '../src/shared/http.ts'

function answer(error: unknown) {
  const res = { code: 0, body: {} as Record<string, unknown>, status(code: number) { this.code = code; return this }, json(body: Record<string, unknown>) { this.body = body; return this } }
  new ErrorFilter().catch(error, { switchToHttp: () => ({ getResponse: () => res }) } as unknown as ArgumentsHost)
  return res
}

describe('a failure a person can report', () => {
  it('carries a reference that is also in the log, and none of the details', () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    const res = answer(new Error('duplicate key in supplier Nimbus'))
    expect(res.code).toBe(500)
    expect(res.body.reference).toMatch(/^[0-9a-f]{8}$/)
    expect(JSON.stringify(res.body)).not.toContain('Nimbus')
    expect(String(log.mock.calls[0]![0])).toContain(`[${res.body.reference}]`)
    expect(String(log.mock.calls[0]![0])).toContain('Nimbus')
    log.mockRestore()
  })
  it('gives no reference to an expected refusal', () => {
    expect(answer(new NotFoundException('Not found')).body).toEqual({ message: 'Not found' })
  })
})
