import { describe, expect, test } from 'bun:test'
import {
  parseArguments,
  parseArgumentNames,
  generateProgressiveArgumentHint,
  substituteArguments,
  substitutePromptArguments,
} from '../argumentSubstitution'
import {
  expandPromptVariables,
  renderShellEdits,
  wrapPastedContent,
} from '../pasteRanges'

// ─── parseArguments ─────────────────────────────────────────────────────

describe('parseArguments', () => {
  test('splits simple arguments', () => {
    expect(parseArguments('foo bar baz')).toEqual(['foo', 'bar', 'baz'])
  })

  test('handles quoted strings', () => {
    expect(parseArguments('foo "hello world" baz')).toEqual([
      'foo',
      'hello world',
      'baz',
    ])
  })

  test('handles single-quoted strings', () => {
    expect(parseArguments("foo 'hello world' baz")).toEqual([
      'foo',
      'hello world',
      'baz',
    ])
  })

  test('handles escaped quotes inside quoted strings', () => {
    expect(parseArguments('foo "hello \\"world\\"" baz')).toEqual([
      'foo',
      'hello "world"',
      'baz',
    ])
  })

  test('returns empty for empty string', () => {
    expect(parseArguments('')).toEqual([])
  })

  test('returns empty for whitespace only', () => {
    expect(parseArguments('   ')).toEqual([])
  })
})

// ─── parseArgumentNames ─────────────────────────────────────────────────

describe('parseArgumentNames', () => {
  test('parses space-separated string', () => {
    expect(parseArgumentNames('foo bar baz')).toEqual(['foo', 'bar', 'baz'])
  })

  test('accepts array input', () => {
    expect(parseArgumentNames(['foo', 'bar'])).toEqual(['foo', 'bar'])
  })

  test('filters out numeric-only names', () => {
    expect(parseArgumentNames('foo 123 bar')).toEqual(['foo', 'bar'])
  })

  test('filters out empty strings', () => {
    expect(parseArgumentNames(['foo', '', 'bar'])).toEqual(['foo', 'bar'])
  })

  test('returns empty for undefined', () => {
    expect(parseArgumentNames(undefined)).toEqual([])
  })
})

// ─── generateProgressiveArgumentHint ────────────────────────────────────

describe('generateProgressiveArgumentHint', () => {
  test('shows remaining arguments', () => {
    expect(generateProgressiveArgumentHint(['a', 'b', 'c'], ['x'])).toBe(
      '[b] [c]',
    )
  })

  test('returns undefined when all filled', () => {
    expect(generateProgressiveArgumentHint(['a'], ['x'])).toBeUndefined()
  })

  test('shows all when none typed', () => {
    expect(generateProgressiveArgumentHint(['a', 'b'], [])).toBe('[a] [b]')
  })
})

// ─── substituteArguments ────────────────────────────────────────────────

describe('substituteArguments', () => {
  test('replaces $ARGUMENTS with full args', () => {
    expect(substituteArguments('run $ARGUMENTS', 'foo bar')).toBe('run foo bar')
  })

  test('replaces indexed $ARGUMENTS[0]', () => {
    expect(substituteArguments('run $ARGUMENTS[0]', 'foo bar')).toBe('run foo')
  })

  test('replaces shorthand $0, $1', () => {
    expect(substituteArguments('$0 and $1', 'hello world')).toBe(
      'hello and world',
    )
  })

  test('replaces out-of-range index with empty string', () => {
    expect(substituteArguments('$5', 'hello world')).toBe('')
  })

  test('reuses same placeholder multiple times', () => {
    expect(substituteArguments('cmd $0 $1 $0', 'alpha beta')).toBe(
      'cmd alpha beta alpha',
    )
  })

  test('replaces named arguments', () => {
    expect(substituteArguments('file: $name', 'test.txt', true, ['name'])).toBe(
      'file: test.txt',
    )
  })

  test('returns content unchanged for undefined args', () => {
    expect(substituteArguments('hello', undefined)).toBe('hello')
  })

  test('appends ARGUMENTS when no placeholder found', () => {
    expect(substituteArguments('run this', 'extra')).toBe(
      'run this\n\nARGUMENTS: extra',
    )
  })

  test('does not append when appendIfNoPlaceholder is false', () => {
    expect(substituteArguments('run this', 'extra', false)).toBe('run this')
  })

  test('does not append for empty args string', () => {
    expect(substituteArguments('run this', '')).toBe('run this')
  })
})

describe('paste ranges in generated prompts', () => {
  const paste = { start: 6, end: 10, id: 'abcd', path: '/notes' }

  test('ignores a discarded argument also present in the template', () => {
    expect(
      substitutePromptArguments('Use the same format for $0.', 'first same', [], [
        paste,
      ]),
    ).toEqual({ text: 'Use the same format for first.', ranges: [] })
  })

  test('tracks repeated substitutions without tagging equal typed text', () => {
    const prompt = substitutePromptArguments(
      'same $1 $0 $second $ARGUMENTS[1]',
      'same same',
      ['first', 'second'],
      [{ ...paste, start: 5, end: 9 }],
    )
    expect(prompt.text).toBe('same same same same same')
    expect(prompt.ranges).toEqual([
      { ...paste, start: 5, end: 9 },
      { ...paste, start: 15, end: 19 },
      { ...paste, start: 20, end: 24 },
    ])
  })

  test('maps partial pastes inside quoted arguments', () => {
    const prompt = substitutePromptArguments('$1', 'a "ab same"', [], [paste])
    expect(prompt.text).toBe('ab same')
    expect(prompt.ranges).toEqual([{ ...paste, start: 3, end: 7 }])
  })

  test('keeps pasted replacement syntax literal', () => {
    const args = '$1 $&'
    const range = { ...paste, start: 0, end: args.length }
    const prompt = substitutePromptArguments('> $ARGUMENTS', args, [], [range])
    expect(prompt.text).toBe('> $1 $&')
    expect(prompt.ranges).toEqual([{ ...paste, start: 2, end: 7 }])
  })

  test('tracks implicitly appended arguments', () => {
    const prompt = substitutePromptArguments('same', 'first same', [], [paste])
    expect(prompt.text).toBe('same\n\nARGUMENTS: first same')
    expect(prompt.ranges).toEqual([{ ...paste, start: 23, end: 27 }])
  })
})

describe('paste ranges after argument and template expansion', () => {
  test('keeps later tokens after quoted escapes without guessing by value', () => {
    const args = String.raw`foo "hello \"world\"" baz baz`
    const prompt = substitutePromptArguments('$2 / $3', args, [], [
      { start: args.length - 3, end: args.length, id: 'abcd' },
    ])
    expect(prompt.text).toBe('baz / baz')
    expect(prompt.ranges).toEqual([{ start: 6, end: 9, id: 'abcd' }])
  })

  test('preserves the next named argument after an escaped space', () => {
    const args = String.raw`one\ two three`
    const prompt = substitutePromptArguments('$last', args, ['first', 'last'], [
      { start: args.length - 5, end: args.length, id: 'abcd' },
    ])
    expect(prompt.text).toBe('three')
    expect(prompt.ranges).toEqual([{ start: 0, end: 5, id: 'abcd' }])
  })

  test('shifts repeated pastes around plugin, directory and session values', () => {
    const prompt = substitutePromptArguments(
      '${CLAUDE_PLUGIN_ROOT} $0 ${CLAUDE_SKILL_DIR} ${CLAUDE_SESSION_ID} $0',
      'baz',
      [],
      [{ start: 0, end: 3, id: 'abcd' }],
    )
    const expanded = expandPromptVariables(prompt, 's', '/dir', text =>
      text.replace('${CLAUDE_PLUGIN_ROOT}', '/plugin'),
    )
    expect(expanded.text).toBe('/plugin baz /dir s baz')
    expect(expanded.ranges).toEqual([
      { start: 8, end: 11, id: 'abcd' },
      { start: 19, end: 22, id: 'abcd' },
    ])
  })

  test('keeps template syntax inside a paste literal', () => {
    const text = '${CLAUDE_SESSION_ID}'
    const ranges = [{ start: 0, end: text.length, id: 'abcd' }]
    expect(expandPromptVariables({ text, ranges }, 's')).toEqual({ text, ranges })
  })

  test('does not tag output or reuse offsets inside replaced commands', () => {
    const ranges = [
      { start: 0, end: 3, id: 'aaaa' },
      { start: 4, end: 7, id: 'bbbb' },
    ]
    const text = renderShellEdits('baz baz', ranges, [
      { start: 0, end: 3, output: 'baz $&' },
    ])
    expect(text).toBe('baz $& ' + wrapPastedContent('baz', undefined, 'bbbb'))
  })
})
