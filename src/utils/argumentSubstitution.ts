/**
 * Utility for substituting $ARGUMENTS placeholders in skill/command prompts.
 *
 * Supports:
 * - $ARGUMENTS - replaced with the full arguments string
 * - $ARGUMENTS[0], $ARGUMENTS[1], etc. - replaced with individual indexed arguments
 * - $0, $1, etc. - shorthand for $ARGUMENTS[0], $ARGUMENTS[1]
 * - Named arguments (e.g., $foo, $bar) - when argument names are defined in frontmatter
 *
 * Arguments are parsed using shell-quote for proper shell argument handling.
 */

import escapeRegExp from 'lodash-es/escapeRegExp.js'
import { type PasteRanges, slicePastes } from './pasteRanges.js'
import { tryParseShellCommand } from './bash/shellQuote.js'

/**
 * Parse an arguments string into an array of individual arguments.
 * Uses shell-quote for proper shell argument parsing including quoted strings.
 *
 * Examples:
 * - "foo bar baz" => ["foo", "bar", "baz"]
 * - 'foo "hello world" baz' => ["foo", "hello world", "baz"]
 * - "foo 'hello world' baz" => ["foo", "hello world", "baz"]
 */
export function parseArguments(args: string): string[] {
  if (!args || !args.trim()) {
    return []
  }

  // Return $KEY to preserve variable syntax literally (don't expand variables)
  const result = tryParseShellCommand(args, key => `$${key}`)
  if (!result.success) {
    // Fall back to simple whitespace split if parsing fails
    return args.split(/\s+/).filter(Boolean)
  }

  // Filter to only string tokens (ignore shell operators, etc.)
  return result.tokens.filter(
    (token): token is string => typeof token === 'string',
  )
}

/**
 * Parse argument names from the frontmatter 'arguments' field.
 * Accepts either a space-separated string or an array of strings.
 *
 * Examples:
 * - "foo bar baz" => ["foo", "bar", "baz"]
 * - ["foo", "bar", "baz"] => ["foo", "bar", "baz"]
 */
export function parseArgumentNames(
  argumentNames: string | string[] | undefined,
): string[] {
  if (!argumentNames) {
    return []
  }

  // Filter out empty strings and numeric-only names (which conflict with $0, $1 shorthand)
  const isValidName = (name: string): boolean =>
    typeof name === 'string' && name.trim() !== '' && !/^\d+$/.test(name)

  if (Array.isArray(argumentNames)) {
    return argumentNames.filter(isValidName)
  }
  if (typeof argumentNames === 'string') {
    return argumentNames.split(/\s+/).filter(isValidName)
  }
  return []
}

/**
 * Generate argument hint showing remaining unfilled args.
 * @param argNames - Array of argument names from frontmatter
 * @param typedArgs - Arguments the user has typed so far
 * @returns Hint string like "[arg2] [arg3]" or undefined if all filled
 */
export function generateProgressiveArgumentHint(
  argNames: string[],
  typedArgs: string[],
): string | undefined {
  const remaining = argNames.slice(typedArgs.length)
  if (remaining.length === 0) return undefined
  return remaining.map(name => `[${name}]`).join(' ')
}

/**
 * Substitute $ARGUMENTS placeholders in content with actual argument values.
 *
 * @param content - The content containing placeholders
 * @param args - The raw arguments string (may be undefined/null)
 * @param appendIfNoPlaceholder - If true and no placeholders are found, appends "ARGUMENTS: {args}" to content
 * @param argumentNames - Optional array of named arguments (e.g., ["foo", "bar"]) that map to indexed positions
 * @returns The content with placeholders substituted
 */
export function substituteArguments(
  content: string,
  args: string | undefined,
  appendIfNoPlaceholder = true,
  argumentNames: string[] = [],
): string {
  if (args === undefined || args === null) return content
  return substitutePromptArguments(
    content,
    args,
    argumentNames,
    [],
    appendIfNoPlaceholder,
  ).text
}

// Walk raw tokens by position. Quotes and escapes change the decoded
// length, so a transformed token cannot determine the next token's offset.
function argumentOffsets(args: string, values: string[]): (number | undefined)[] {
  const offsets: (number | undefined)[] = []
  let cursor = 0
  for (const value of values) {
    while (/\s/.test(args[cursor] ?? '')) cursor++
    const start = cursor
    let quote = ''
    while (cursor < args.length) {
      const char = args[cursor]!
      if (!quote && /\s/.test(char)) break
      if (!quote && /[|&;()<>]/.test(char)) return offsets
      if (char === '\\' && quote !== "'") {
        cursor += 2
        continue
      }
      if (char === quote) quote = ''
      else if (!quote && (char === '"' || char === "'")) quote = char
      cursor++
    }
    const raw = args.slice(start, cursor)
    if (raw === value) offsets.push(start)
    else if (raw === `"${value}"` || raw === `'${value}'`) offsets.push(start + 1)
    else offsets.push(undefined)
  }
  return offsets
}

// Substitute only placeholders in the original template. Inserted argument
// text is never interpreted as a second placeholder or a replacement pattern.
export function substitutePromptArguments(
  template: string,
  args: string,
  names: string[] = [],
  pastes: PasteRanges = [],
  append = true,
): { text: string; ranges: PasteRanges } {
  const values = parseArguments(args)
  const offsets = pastes.length ? argumentOffsets(args, values) : []
  const named = names.filter(Boolean).map(escapeRegExp).join('|')
  const pattern = new RegExp(
    '\\$ARGUMENTS\\[(\\d+)\\]|\\$(\\d+)(?!\\w)' +
      (named ? '|\\$(' + named + ')(?![\\[\\w])' : '') +
      '|\\$ARGUMENTS',
    'g',
  )
  const ranges: PasteRanges = []
  let text = ''
  let cursor = 0
  function insert(value: string, offset: number | undefined) {
    if (offset !== undefined && pastes.length) {
      for (const range of slicePastes(pastes, offset, value.length)) {
        ranges.push({
          ...range,
          start: text.length + range.start,
          end: text.length + range.end,
        })
      }
    }
    text += value
  }

  for (const match of template.matchAll(pattern)) {
    text += template.slice(cursor, match.index)
    cursor = match.index + match[0].length
    if (match[0] === '$ARGUMENTS' && !match[3]) {
      insert(args, 0)
    } else {
      const index = match[3]
        ? names.indexOf(match[3])
        : Number(match[1] ?? match[2])
      insert(values[index] ?? '', offsets[index])
    }
  }
  text += template.slice(cursor)
  if (!cursor && append && args) {
    text += '\n\nARGUMENTS: '
    insert(args, 0)
  }
  return { text, ranges }
}
