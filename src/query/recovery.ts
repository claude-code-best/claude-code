import { feature } from 'bun:bundle'
import type {
  AssistantMessage,
  Message,
  StreamEvent,
} from '../types/message.js'
import { isPromptTooLongMessage } from '../services/api/errors.js'
const reactiveCompact = feature('REACTIVE_COMPACT')
  ? (require('../services/compact/reactiveCompact.js') as typeof import('../services/compact/reactiveCompact.js'))
  : null
const contextCollapse = feature('CONTEXT_COLLAPSE')
  ? (require('../services/contextCollapse/index.js') as typeof import('../services/contextCollapse/index.js'))
  : null

// Hoist the media gate for one request. A flag change between streaming and
// settlement must never cause an error to be withheld and then lost.
export function isRecoverableError(
  message: Message | StreamEvent,
  querySource: string,
  mediaRecoveryEnabled: boolean,
): boolean {
  if (message.type !== 'assistant') return false
  const assistant = message as AssistantMessage
  return Boolean(
    assistant.apiError === 'max_output_tokens' ||
      contextCollapse?.isWithheldPromptTooLong(
        assistant,
        msg => isPromptTooLongMessage(msg as AssistantMessage),
        querySource,
      ) ||
      reactiveCompact?.isWithheldPromptTooLong(assistant) ||
      (mediaRecoveryEnabled &&
        reactiveCompact?.isWithheldMediaSizeError(assistant)),
  )
}

export { reactiveCompact, contextCollapse }
