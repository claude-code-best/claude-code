import {
  BASH_STDERR_TAG,
  BASH_STDOUT_TAG,
  LOCAL_COMMAND_STDERR_TAG,
  LOCAL_COMMAND_STDOUT_TAG,
  TASK_NOTIFICATION_TAG,
  TEAMMATE_MESSAGE_TAG,
  TICK_TAG,
} from '../constants/xml.js'
import type { Message, UserMessage } from '../types/message.js'
import { isSyntheticMessage } from '../utils/messages.js'

const generatedMarkers = [
  `<${LOCAL_COMMAND_STDOUT_TAG}>`,
  `<${LOCAL_COMMAND_STDERR_TAG}>`,
  `<${BASH_STDOUT_TAG}>`,
  `<${BASH_STDERR_TAG}>`,
  `<${TASK_NOTIFICATION_TAG}>`,
  `<${TICK_TAG}>`,
  `<${TEAMMATE_MESSAGE_TAG}`,
]

/** Shared policy for terminal selection, SDK replay, and file history. */
export function selectableUserMessagesFilter(
  message: Message,
): message is UserMessage {
  if (
    message.type !== 'user' ||
    !message.message ||
    message.isMeta ||
    message.isCompactSummary ||
    message.isVisibleInTranscriptOnly ||
    isSyntheticMessage(message)
  )
    return false
  const content = message.message.content
  if (Array.isArray(content) && content[0]?.type === 'tool_result') return false
  const lastBlock = Array.isArray(content) ? content.at(-1) : undefined
  const text =
    typeof content === 'string'
      ? content
      : lastBlock?.type === 'text'
        ? lastBlock.text
        : ''
  return !generatedMarkers.some(marker => text.includes(marker))
}
