import type { Base64ImageSource } from '@anthropic-ai/sdk/resources/messages.mjs'
import type { PastedContent } from '../../utils/config.js'
type EncodedInput =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image'; source: Base64ImageSource }
    >

/** Keep one ordered encoding for the transcript and wire, with independent arrays. */
export function encodeRemoteInput(
  input: string,
  pastedContents: Readonly<Record<number, PastedContent>>,
): {
  messageContent: EncodedInput
  remoteContent: EncodedInput
  imagePasteIds?: number[]
} {
  const text = input.trim()
  const pasted = Object.values(pastedContents)
  if (!pasted.length) return { messageContent: text, remoteContent: text }
  const blocks: Exclude<EncodedInput, string> = []
  const ids: number[] = []
  if (text) blocks.push({ type: 'text', text })
  for (const paste of pasted) {
    if (paste.type === 'text') {
      blocks.push({ type: 'text', text: paste.content })
    } else {
      ids.push(paste.id)
      blocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: (paste.mediaType ??
            'image/png') as Base64ImageSource['media_type'],
          data: paste.content,
        },
      })
    }
  }
  return {
    messageContent: blocks,
    remoteContent: blocks.map(block => ({ ...block })),
    imagePasteIds: ids.length ? ids : undefined,
  }
}
