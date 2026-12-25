import { describe, expect, it } from 'vitest'
import { parsePercent, parseTable } from '../src/index.ts'

describe('reading a spreadsheet', () => {
  it('reads CSV with quotes, separators and line breaks inside a cell', () => {
    expect(parseTable('\uFEFFName,Note\r\n"Suite, large","He said ""yes""\nthen left"\r\n')).toEqual([['Name', 'Note'], ['Suite, large', 'He said "yes"\nthen left']])
  })
  it('reads cells copied from a spreadsheet, and files that use semicolons', () => {
    expect(parseTable('Name\tCost\nA\t1,500')).toEqual([['Name', 'Cost'], ['A', '1,500']])
    expect(parseTable('Name;Cost\nA;1,5')).toEqual([['Name', 'Cost'], ['A', '1,5']])
  })
  it('keeps empty rows, so row numbers match the sheet', () => { expect(parseTable('a,b\n,\nc,d')).toHaveLength(3) })
  it('reads percentages exactly', () => {
    expect(['20', '12.5%', '0.05', '100'].map(parsePercent)).toEqual([2000, 1250, 5, 10_000])
    expect(['', '-1', '101', '1.234', 'ten'].map(parsePercent)).toEqual(Array(5).fill(undefined))
  })
})
