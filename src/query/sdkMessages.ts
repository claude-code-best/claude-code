import type { SDKMessage } from '../entrypoints/agentSdkTypes.js'
import type { Message, SystemCompactBoundaryMessage } from '../types/message.js'
import { getSessionId } from '../bootstrap/state.js'
import stripAnsi from 'strip-ansi'
import {
  LOCAL_COMMAND_STDERR_TAG,
  LOCAL_COMMAND_STDOUT_TAG,
} from '../constants/xml.js'
import { categorizeRetryableAPIError } from '../services/api/errors.js'
import type { APIError } from '@anthropic-ai/sdk'
import {
  localCommandOutputToSDKAssistantMessage,
  toSDKCompactMetadata,
} from '../utils/messages/mappers.js'

function hasOutputTag(content: string) {
  return (
    content.includes(`<${LOCAL_COMMAND_STDOUT_TAG}>`) ||
    content.includes(`<${LOCAL_COMMAND_STDERR_TAG}>`)
  )
}

export function compactBoundary(msg: SystemCompactBoundaryMessage): SDKMessage {
  return {
    type: 'system',
    subtype: 'compact_boundary',
    session_id: getSessionId(),
    uuid: msg.uuid,
    compact_metadata: toSDKCompactMetadata(msg.compactMetadata),
  }
}

export function* localCommandMessages(
  messages: Message[],
): Generator<SDKMessage> {
  // Synthetic outputs have no selectable prompt but must reach remote clients.
  for (const msg of messages) {
    const content = msg.message?.content
    if (
      msg.type === 'user' &&
      typeof content === 'string' &&
      (hasOutputTag(content) || msg.isCompactSummary)
    ) {
      yield {
        type: 'user',
        message: { ...msg.message, content: stripAnsi(content) },
        session_id: getSessionId(),
        parent_tool_use_id: null,
        uuid: msg.uuid,
        timestamp: msg.timestamp,
        isReplay: !msg.isCompactSummary,
        isSynthetic: msg.isMeta || msg.isVisibleInTranscriptOnly,
      }
    }
    if (msg.type !== 'system') continue
    if (
      msg.subtype === 'local_command' &&
      typeof msg.content === 'string' &&
      hasOutputTag(msg.content)
    ) {
      yield localCommandOutputToSDKAssistantMessage(msg.content, msg.uuid)
    }
    if (msg.subtype === 'compact_boundary') {
      yield compactBoundary(msg as SystemCompactBoundaryMessage)
    }
  }
}

export function replayUserMessage(msg: Message): SDKMessage {
  const queued =
    msg.type === 'attachment' && msg.attachment?.type === 'queued_command'
      ? msg.attachment
      : undefined
  return {
    type: 'user',
    message: queued ? { role: 'user', content: queued.prompt } : msg.message,
    session_id: getSessionId(),
    parent_tool_use_id: null,
    uuid: queued?.source_uuid || msg.uuid,
    timestamp: msg.timestamp,
    isReplay: true,
  }
}

export function apiRetry(msg: Message): SDKMessage {
  const error = msg.error as APIError
  return {
    type: 'system',
    subtype: 'api_retry',
    attempt: msg.retryAttempt,
    max_retries: msg.maxRetries,
    retry_delay_ms: msg.retryInMs,
    error_status: error.status ?? null,
    error: categorizeRetryableAPIError(error),
    session_id: getSessionId(),
    uuid: msg.uuid,
  }
}
