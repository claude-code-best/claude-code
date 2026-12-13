import type { Message, ContentItem } from 'src/types/message.js'
import type { AgentToolProgress, ShellProgress } from 'src/types/tools.js'

export function isAgentMessage(
  message: Message,
): message is AgentToolProgress['message'] {
  return (
    (message.type === 'user' || message.type === 'assistant') &&
    message.message != null
  )
}

export function isShellProgress(data: unknown): data is ShellProgress {
  return (
    data !== null &&
    typeof data === 'object' &&
    'type' in data &&
    (data.type === 'bash_progress' || data.type === 'powershell_progress') &&
    'output' in data &&
    typeof data.output === 'string' &&
    'fullOutput' in data &&
    typeof data.fullOutput === 'string' &&
    'elapsedTimeSeconds' in data &&
    typeof data.elapsedTimeSeconds === 'number' &&
    'totalLines' in data &&
    typeof data.totalLines === 'number' &&
    (!('totalBytes' in data) ||
      data.totalBytes === undefined ||
      typeof data.totalBytes === 'number') &&
    (!('taskId' in data) ||
      data.taskId === undefined ||
      typeof data.taskId === 'string') &&
    (!('timeoutMs' in data) ||
      data.timeoutMs === undefined ||
      typeof data.timeoutMs === 'number')
  )
}

/** A text-only frame has no tool blocks to render. */
export function progressBlocks(
  message: AgentToolProgress['message'],
): readonly ContentItem[] {
  const content = message.message.content
  return Array.isArray(content) ? content : []
}

export function progressTokens(
  message: AgentToolProgress['message'],
): number | null {
  const usage = message.message.usage
  if (
    !usage ||
    typeof usage.input_tokens !== 'number' ||
    typeof usage.output_tokens !== 'number'
  )
    return null
  const created =
    typeof usage.cache_creation_input_tokens === 'number'
      ? usage.cache_creation_input_tokens
      : 0
  const read =
    typeof usage.cache_read_input_tokens === 'number'
      ? usage.cache_read_input_tokens
      : 0
  return usage.input_tokens + usage.output_tokens + created + read
}
