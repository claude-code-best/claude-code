import { describe, expect, test } from 'bun:test'
import { parseExcelInfo, parseExcelRange } from '../excelData.js'
import { isWindowAction } from '../../platforms/types.js'

describe('PowerShell output', () => {
  test('accepts a singleton sheet with one cell', () => {
    const cell = { row: 1, col: 1, value: true, formula: '=TRUE()' }
    const sheet = {
      name: 'Sheet 1',
      usedRange: { rows: 1, cols: 1 },
      cells: cell,
    }
    expect(parseExcelInfo({ sheetNames: sheet.name, sheets: sheet })).toEqual({
      sheetNames: [sheet.name],
      sheets: [{ ...sheet, cells: [cell] }],
    })
  })
  test('normalizes scalar, row and matrix values', () => {
    expect(parseExcelRange(0)).toEqual([[0]])
    expect(parseExcelRange(['__NULL__', 'x'])).toEqual([[null, 'x']])
    expect(parseExcelRange([[1], [false]])).toEqual([[1], [false]])
  })
  test('rejects objects in cell values', () => {
    expect(() => parseExcelRange([[{}]])).toThrow('Invalid Excel cell')
  })
  test('accepts known window actions only', () => {
    expect(isWindowAction('move_resize')).toBe(true)
    expect(isWindowAction('unknown')).toBe(false)
  })
})
