import type { ToolUseBlock } from '@anthropic-ai/sdk/resources/index.mjs'
import type { AssistantMessage, Message } from '../../types/message.js'

/** Drop large raw tool payloads without mutating objects still rendered by Ink. */
export function forModelRequest(messages: readonly Message[]): Message[] {
  return messages.map(message => {
    if (message.type !== 'user' || message.toolUseResult === undefined)
      return message
    const { toolUseResult: _raw, ...copy } = message
    return copy
  })
}

/** Tool use is authoritative even when a provider omits stop_reason. */
export function getToolBlocks(message: AssistantMessage): ToolUseBlock[] {
  const content = message.message?.content
  if (!Array.isArray(content)) return []
  return content.filter(
    (block): block is ToolUseBlock => block.type === 'tool_use',
  )
}

type BackfillTool = {
  backfillObservableInput?(input: Record<string, unknown>): void
}

/**
 * SDK compatibility fields must never leak into the model's prompt cache.
 * Rewrites alone (e.g. expansion of an existing file path) are ignored to
 * preserve the original serialized transcript for replay.
 */
export function forObserver(
  message: AssistantMessage,
  lookup: (name: string) => BackfillTool | undefined,
): AssistantMessage {
  const content = message.message?.content
  if (!Array.isArray(content)) return message
  let copy: typeof content | undefined
  for (const [index, block] of content.entries()) {
    if (
      block.type !== 'tool_use' ||
      typeof block.input !== 'object' ||
      block.input === null
    )
      continue
    const tool = lookup(block.name)
    if (!tool?.backfillObservableInput) continue
    const original = block.input
    const input = { ...original }
    tool.backfillObservableInput(input)
    if (Object.keys(input).some(key => !(key in original))) {
      copy ??= content.slice()
      copy[index] = { ...block, input }
    }
  }
  return copy
    ? { ...message, message: { ...message.message, content: copy } }
    : message
}

/** Match each tool once in encounter order, retaining the first result per ID. */
export function projectToolSummary(
  blocks: readonly ToolUseBlock[],
  results: readonly Message[],
  lastAssistant?: AssistantMessage,
) {
  const outputs = new Map<string, unknown>()
  for (const result of results) {
    const content = result.message?.content
    if (result.type !== 'user' || !Array.isArray(content)) continue
    for (const item of content) {
      if (item.type === 'tool_result' && !outputs.has(item.tool_use_id)) {
        outputs.set(item.tool_use_id, 'content' in item ? item.content : null)
      }
    }
  }
  const lastContent = lastAssistant?.message.content
  const textBlock = Array.isArray(lastContent)
    ? lastContent.findLast(block => block.type === 'text')
    : undefined
  return {
    lastAssistantText: textBlock?.type === 'text' ? textBlock.text : undefined,
    tools: blocks.map(({ name, input, id }) => ({
      name,
      input,
      output: outputs.has(id) ? outputs.get(id) : null,
    })),
  }
}
