import {
  getPastedTextRefNumLines,
  parseReferences,
} from 'src/utils/pasteReferences.js'
import type { PastedContent } from 'src/utils/config.js'

const TRUNCATION_THRESHOLD = 10000 // Characters before we truncate
const PREVIEW_LENGTH = 1000 // Characters to show at start and end

type TruncatedMessage = {
  truncatedText: string
  placeholderContent: string
}

/**
 * Determines whether the input text should be truncated. If so, it adds a
 * truncated text placeholder and neturns
 *
 * @param text The input text
 * @param nextPasteId The reference id to use
 * @returns The new text to display and separate placeholder content if applicable.
 */
export function maybeTruncateMessageForInput(
  text: string,
  nextPasteId: number,
): TruncatedMessage {
  // If the text is short enough, return it as-is
  if (text.length <= TRUNCATION_THRESHOLD) {
    return {
      truncatedText: text,
      placeholderContent: '',
    }
  }

  // Calculate how much text to keep from start and end
  const startLength = Math.floor(PREVIEW_LENGTH / 2)
  const endLength = Math.floor(PREVIEW_LENGTH / 2)

  // Extract the portions we'll keep
  const startText = text.slice(0, startLength)
  const endText = text.slice(-endLength)

  // Calculate the number of lines that will be truncated
  const placeholderContent = text.slice(startLength, -endLength)
  const truncatedLines = getPastedTextRefNumLines(placeholderContent)

  // Create a placeholder reference similar to pasted text
  const placeholderId = nextPasteId
  const placeholderRef = formatTruncatedTextRef(placeholderId, truncatedLines)

  // Combine the parts with the placeholder
  const truncatedText = startText + placeholderRef + endText

  return {
    truncatedText,
    placeholderContent,
  }
}

function formatTruncatedTextRef(id: number, numLines: number): string {
  return `[...Truncated text #${id} +${numLines} lines...]`
}

export function maybeTruncateInput(
  input: string,
  pastedContents: Record<number, PastedContent>,
): { newInput: string; newPastedContents: Record<number, PastedContent> } {
  if (input.length <= TRUNCATION_THRESHOLD) {
    return { newInput: input, newPastedContents: pastedContents }
  }

  // Keep references visible to the editor and to single-pass expansion.
  // Never scan the contents of a real paste for nested references.
  const refs = parseReferences(input)
  const reserved = new Set(refs.map(ref => ref.id))
  const newPastedContents = { ...pastedContents }
  let nextId = 1
  for (const paste of Object.values(pastedContents)) {
    nextId = Math.max(nextId, paste.id + 1)
  }

  const preview = Math.floor(PREVIEW_LENGTH / 2)
  function shorten(start: number, end: number): string {
    const left = Math.max(start, preview)
    const right = Math.min(end, input.length - preview)
    if (right <= left) return input.slice(start, end)
    while (reserved.has(nextId)) nextId++
    const content = input.slice(left, right)
    const ref = formatTruncatedTextRef(nextId, getPastedTextRefNumLines(content))
    if (content.length <= ref.length) return input.slice(start, end)
    newPastedContents[nextId] = { id: nextId, type: 'text', content }
    nextId++
    return input.slice(start, left) + ref + input.slice(right, end)
  }

  let cursor = 0
  let newInput = ''
  for (const ref of refs) {
    newInput += shorten(cursor, ref.index) + ref.match
    cursor = ref.index + ref.match.length
  }
  newInput += shorten(cursor, input.length)
  return { newInput, newPastedContents }
}
