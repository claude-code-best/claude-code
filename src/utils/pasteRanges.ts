import type { UserMessage } from '../types/message.js'

export type PasteRanges = NonNullable<UserMessage['pasteRanges']>

// Avoid matching closing tags already in the paste. If all four-digit
// IDs occur, extend the ID rather than dropping or rewriting user text.
export function pasteId(text: string): string {
  const first = Math.floor(Math.random() * 0x10000)
  const hex = (n: number) => n.toString(16).padStart(4, '0')
  if (!text.includes(`</pasted_content id="${hex(first)}"`)) return hex(first)

  const used = new Set(
    Array.from(text.matchAll(/<\/pasted_content id="([0-9a-f]+)"/g), m => m[1]),
  )
  for (let i = 1; ; i++) {
    const id = hex(i < 0x10000 ? (first + i) % 0x10000 : i)
    if (!used.has(id)) return id
  }
}

export function wrapPastedContent(
  text: string,
  path?: string,
  id = pasteId(text),
): string {
  const pathAttr = path ? ` path="${path}"` : ''
  return `<pasted_content id="${id}">
${text}
</pasted_content id="${id}"${pathAttr}>`
}

export function renderPastes(text: string, ranges?: PasteRanges): string {
  if (!ranges?.length) return text
  let result = ''
  let cursor = 0
  for (const { start, end, path, id } of ranges) {
    if (start < cursor || end > text.length || start >= end) return text
    result += text.slice(cursor, start)
    result += wrapPastedContent(text.slice(start, end), path, id)
    cursor = end
  }
  return result + text.slice(cursor)
}

// Both queued prompts and slash arguments can trim the expanded input.
// Clip by position so repeated text and pasted command prefixes work too.
export function slicePastes(
  ranges: PasteRanges,
  offset: number,
  length: number,
): PasteRanges {
  return ranges
    .map(range => ({
      ...range,
      start: Math.max(0, range.start - offset),
      end: Math.min(length, range.end - offset),
    }))
    .filter(range => range.start < range.end)
}

type PromptPaste = { input: string; ranges: PasteRanges }

export function argumentPastes(args: string, paste?: PromptPaste): PasteRanges {
  if (!args || !paste) return []
  const input = paste.input.trimEnd()
  if (!input.endsWith(args)) return []
  return slicePastes(paste.ranges, input.length - args.length, args.length)
}

export function renderQuestion(question: string, paste?: PromptPaste): string {
  return renderPastes(question, argumentPastes(question, paste))
}

// Command builders parse raw arguments and may return only individual values.
// Match the full argument list first to distinguish repeated typed/pasted text.
// Never guess offsets for transformed values or rescan inserted markup.
export function renderPromptPastes(
  text: string,
  args: string,
  ranges: PasteRanges,
): string {
  if (!args || !ranges.length) return text
  const offset = text.indexOf(args)
  if (offset >= 0) {
    // Repeated argument strings may also be part of the template.
    if (offset !== text.lastIndexOf(args)) return text
    return (
      text.slice(0, offset) +
      renderPastes(args, ranges) +
      text.slice(offset + args.length)
    )
  }

  const matches: PasteRanges = []
  for (const range of ranges) {
    const value = args.slice(range.start, range.end)
    if (!value || args.indexOf(value) !== args.lastIndexOf(value)) continue
    const start = text.indexOf(value)
    if (start < 0 || start !== text.lastIndexOf(value)) continue
    matches.push({ ...range, start, end: start + value.length })
  }
  return renderPastes(text, matches.sort((a, b) => a.start - b.start))
}

// Work on an API copy. Consume the metadata before adjacent messages merge.
export function renderUserPastes(user: UserMessage): UserMessage {
  if (!user.pasteRanges?.length) return user
  const { pasteRanges, ...copy } = user
  const message = { ...user.message }
  const content = message.content
  if (typeof content === 'string') {
    message.content = renderPastes(content, pasteRanges)
  } else if (content?.[0]?.type === 'text') {
    // processTextPrompt puts the prompt before any pasted images.
    const first = content[0]
    message.content = content.slice()
    message.content[0] = {
      ...first,
      text: renderPastes(first.text, pasteRanges),
    }
  }
  return { ...copy, message }
}
