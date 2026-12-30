import type { PastedContent } from './config.js'
import type { PasteRanges } from './pasteRanges.js'

// Note: The original text paste implementation would consider input like
// "line1\nline2\nline3" to have +2 lines, not 3 lines. We preserve that
// behavior here.
export function getPastedTextRefNumLines(text: string): number {
  return (text.match(/\r\n|\r|\n/g) || []).length
}

export function formatPastedTextRef(id: number, numLines: number): string {
  if (numLines === 0) {
    return `[Pasted text #${id}]`
  }
  return `[Pasted text #${id} +${numLines} lines]`
}

export function formatImageRef(id: number): string {
  return `[Image #${id}]`
}

export function parseReferences(
  input: string,
): Array<{ id: number; match: string; index: number }> {
  const referencePattern =
    /\[(Pasted text|Image|\.\.\.Truncated text) #(\d+)(?: \+\d+ lines)?(\.)*\]/g
  const matches = [...input.matchAll(referencePattern)]
  return matches
    .map(match => ({
      id: parseInt(match[2] || '0', 10),
      match: match[0],
      index: match.index,
    }))
    .filter(match => match.id > 0)
}

// One allocator per editor restore, including all commands in a queue batch.
// Reserve literal placeholders too, so restoring a paste cannot activate one.
export function createPasteRestorer(inputs: string[], ids: number[] = []) {
  const reserved = new Set(ids)
  for (const input of inputs) {
    for (const ref of parseReferences(input)) reserved.add(ref.id)
  }
  let nextId = 1
  const textPastes: PastedContent[] = []

  function restore(text: string, ranges?: PasteRanges): string {
    if (!ranges?.length) return text
    let cursor = 0
    for (const { start, end } of ranges) {
      if (start < cursor || end <= start || end > text.length) return text
      cursor = end
    }

    cursor = 0
    let result = ''
    for (const { start, end, path } of ranges) {
      while (reserved.has(nextId)) nextId++
      const id = nextId++
      const content = text.slice(start, end)
      textPastes.push({ id, type: 'text', content, sourcePath: path })
      result += text.slice(cursor, start)
      result += formatPastedTextRef(id, getPastedTextRefNumLines(content))
      cursor = end
    }
    return result + text.slice(cursor)
  }

  return { restore, textPastes }
}
