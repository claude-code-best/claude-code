import { FORK_BOILERPLATE_TAG } from '../../constants/xml.js'
import type { Message, UserMessage } from '../../types/message.js'

const openTag = `<${FORK_BOILERPLATE_TAG}>`

function isBoilerplate(block: { type: string; text?: string }): boolean {
  return (
    block.type === 'text' &&
    typeof block.text === 'string' &&
    block.text.includes(openTag)
  )
}

/**
 * Show a fork prompt as one standalone bubble. Keep tool results in the
 * carrier so its parent's tool calls are closed. Never edit the API history.
 */
export function projectForkPrompt(
  messages: Message[],
  prompt: string,
  createPrompt: () => UserMessage,
): Message[] {
  const trimmed = prompt.trim()
  let carrier = -1
  let lastToolUse = -1
  let displayed = false
  for (const [i, row] of messages.entries()) {
    const blocks = row.message?.content
    if (!Array.isArray(blocks)) continue
    if (row.type === 'user') {
      if (blocks.some(isBoilerplate)) {
        carrier = i
      } else if (!displayed) {
        const first = blocks.find(block => block.type === 'text')
        displayed = first?.text.trim() === trimmed
      }
    } else if (
      row.type === 'assistant' &&
      blocks.some(block => block.type === 'tool_use')
    ) {
      lastToolUse = i
    }
  }
  if (carrier === -1 && displayed) return messages
  const result = messages.slice()
  const row = result[carrier]
  if (row && Array.isArray(row.message?.content)) {
    result[carrier] = {
      ...row,
      message: {
        ...row.message,
        content: row.message.content.filter(block => !isBoilerplate(block)),
      },
    }
  }
  if (!displayed)
    result.splice(
      (carrier === -1 ? lastToolUse : carrier) + 1,
      0,
      createPrompt(),
    )
  return result
}
