import { describe, expect, test } from 'bun:test'
import { normalizeExportFilename } from '../exportFilename.js'

describe('normalizeExportFilename', () => {
  test('does not treat dots in leading ./ as an extension (issue #1419)', () => {
    expect(normalizeExportFilename('./session')).toBe('session.txt')
  })

  test('does not strip dotted parent directory names (issue #1419)', () => {
    expect(normalizeExportFilename('./notes.v1/dialog')).toBe(
      'notes.v1/dialog.txt',
    )
  })

  test('replaces the extension on the final component only', () => {
    expect(normalizeExportFilename('notes.v1/dialog.md')).toBe(
      'notes.v1/dialog.txt',
    )
    expect(normalizeExportFilename('a.b/c.d/e.json')).toBe('a.b/c.d/e.txt')
  })

  test('already-normalized .txt paths are preserved', () => {
    expect(normalizeExportFilename('session.txt')).toBe('session.txt')
    expect(normalizeExportFilename('./notes.v1/dialog.txt')).toBe(
      './notes.v1/dialog.txt',
    )
  })

  test('dotfiles are not stripped', () => {
    expect(normalizeExportFilename('.session')).toBe('.session.txt')
    expect(normalizeExportFilename('notes.v1/.hidden')).toBe(
      'notes.v1/.hidden.txt',
    )
  })

  test('handles empty and nested paths', () => {
    expect(normalizeExportFilename('')).toBe('conversation.txt')
    // Trailing slash: last component is still 'notes.v1', so '.v1' is its extension.
    expect(normalizeExportFilename('notes.v1/')).toBe('notes.txt')
  })
})
