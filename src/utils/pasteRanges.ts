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

// Expand template text only. Pasted literals are opaque, and their new
// offsets follow the actual length of each expanded prefix.
export function expandPromptVariables(
  prompt: { text: string; ranges: PasteRanges },
  sessionId: string,
  directory?: string,
  expandPlugin?: (text: string) => string,
): { text: string; ranges: PasteRanges } {
  const skillDir =
    process.platform === 'win32' ? directory?.replace(/\\/g, '/') : directory
  function expand(value: string) {
    return (expandPlugin?.(value) ?? value)
      .replace(/\$\{CLAUDE_SKILL_DIR\}/g, match => skillDir || match)
      .replace(/\$\{CLAUDE_SESSION_ID\}/g, () => sessionId)
  }

  let text = ''
  let cursor = 0
  const ranges = prompt.ranges.map(range => {
    text += expand(prompt.text.slice(cursor, range.start))
    const start = text.length
    text += prompt.text.slice(range.start, range.end)
    cursor = range.end
    return { ...range, start, end: text.length }
  })
  text += expand(prompt.text.slice(cursor))
  return { text, ranges }
}

// Edits are ordered by source position. Keep shell output literal, and
// render only the surviving parts of the original prompt between edits.
export function renderShellEdits(
  text: string,
  ranges: PasteRanges,
  edits: ({ start: number; end: number; output: string } | undefined)[],
): string {
  let cursor = 0
  let result = ''
  function originalUntil(end: number) {
    const spans = slicePastes(ranges, cursor, end - cursor)
    return renderPastes(text.slice(cursor, end), spans)
  }
  for (const edit of edits) {
    if (!edit || edit.start < cursor) continue
    result += originalUntil(edit.start) + edit.output
    cursor = edit.end
  }
  return result + originalUntil(text.length)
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
