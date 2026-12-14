import type { AssistantMessage, UserMessage } from '../types/message.js'
import { getToolBlocks } from '../application/query/messageProjection.js'
import {
  createUserMessage,
  createUserInterruptionMessage,
} from '../utils/messages.js'
import type { ToolUseContext } from '../Tool.js'
import { feature } from 'bun:bundle'

export function* yieldMissingToolResultBlocks(
  assistantMessages: AssistantMessage[],
  errorMessage: string,
): Generator<UserMessage> {
  for (const assistantMessage of assistantMessages) {
    for (const toolUse of getToolBlocks(assistantMessage)) {
      yield createUserMessage({
        content: [
          {
            type: 'tool_result',
            content: errorMessage,
            is_error: true,
            tool_use_id: toolUse.id,
          },
        ],
        toolUseResult: errorMessage,
        sourceToolAssistantUUID: assistantMessage.uuid,
      })
    }
  }
}

export async function* finishInterruption(
  toolUseContext: ToolUseContext,
  toolUse: boolean,
): AsyncGenerator<UserMessage, void> {
  // A subagent must never release its parent's computer-use lock.
  if (feature('CHICAGO_MCP')) {
    if (!toolUseContext.agentId) {
      try {
        const { cleanupComputerUseAfterTurn } = await import(
          '../utils/computerUse/cleanup.js'
        )
        await cleanupComputerUseAfterTurn(toolUseContext)
      } catch {
        // Optional cleanup must not mask an interrupt.
      }
    }
  }
  if (toolUseContext.abortController.signal.reason !== 'interrupt') {
    yield createUserInterruptionMessage({ toolUse })
  }
}
