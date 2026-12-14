export interface CellInfo {
  row: number
  col: number
  value: string | number | boolean | null
  formula?: string
}

export interface SheetInfo {
  name: string
  usedRange: { rows: number; cols: number }
  cells: CellInfo[]
}

export interface ExcelInfo {
  sheets: SheetInfo[]
  sheetNames: string[]
}

// PowerShell may collapse a single-element array to the element itself.
function list(value: unknown): unknown[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Invalid Excel record')
  }
  return value as Record<string, unknown>
}

function name(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Invalid sheet name')
  return value
}

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value))
    throw new TypeError('Invalid Excel index')
  return value
}

export function parseCellValue(value: unknown): CellInfo['value'] {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    typeof value === 'number'
  )
    return value
  throw new TypeError('Invalid Excel cell')
}

export function parseExcelInfo(value: unknown): ExcelInfo {
  const workbook = record(value)
  return {
    sheetNames: list(workbook.sheetNames).map(name),
    sheets: list(workbook.sheets).map(raw => {
      const sheet = record(raw)
      const range = record(sheet.usedRange)
      return {
        name: name(sheet.name),
        usedRange: { rows: integer(range.rows), cols: integer(range.cols) },
        cells: list(sheet.cells).map(raw => {
          const cell = record(raw)
          return {
            row: integer(cell.row),
            col: integer(cell.col),
            value: parseCellValue(cell.value),
            ...(typeof cell.formula === 'string'
              ? { formula: cell.formula }
              : {}),
          }
        }),
      }
    }),
  }
}

export function parseExcelRange(value: unknown): CellInfo['value'][][] {
  const parsed = list(value)
  const rows = Array.isArray(parsed[0]) ? parsed : [parsed]
  return rows.map(row =>
    list(row).map(cell => (cell === '__NULL__' ? null : parseCellValue(cell))),
  )
}
