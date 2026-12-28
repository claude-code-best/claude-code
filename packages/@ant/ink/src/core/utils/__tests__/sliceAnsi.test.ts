import { describe, expect, test } from 'bun:test'
import sliceAnsi from '../sliceAnsi.js'

describe('sliceAnsi', () => {
  test('does not render a literal undefined for one-shot OSC commands', () => {
    expect(sliceAnsi('a\x1b]0;title\x07b', 0, 2)).toBe('ab')
  })
  test('keeps a hyperlink paired around the visible portion', () => {
    const open = '\x1b]8;;https://example.com\x07'
    const close = '\x1b]8;;\x07'
    expect(sliceAnsi(open + 'ab' + close, 1, 2)).toBe(open + 'b' + close)
  })
  test('respects double-width cells when clipping colored text', () => {
    expect(sliceAnsi('a\x1b[31m中b\x1b[39m', 1, 3)).toBe('\x1b[31m中\x1b[39m')
  })
})
