import type { Screen } from '../../screens/repl/useTranscriptPager.js'
import type { Tools } from '../../Tool.js'
import type {
  ContentItem,
  MessageContent,
  RenderableMessage,
} from '../../types/message.js'
import {
  getSearchExtraToolsOrReadInfo,
  getToolUseIdsFromCollapsedGroup,
  hasAnyToolInProgress,
} from '../../utils/collapseReadSearch.js'
import {
  getToolUseID,
  hasUnresolvedHooksFromLookup,
  type MessageLookups,
} from '../../utils/messages.js'
import { every } from '../../utils/set.js'

function firstBlock(
  content: MessageContent | undefined,
): ContentItem | undefined {
  return Array.isArray(content) ? content[0] : undefined
}

/**
 * Scans forward from `index+1` to check if any "real" content follows. Used to
 * decide whether a collapsed read/search group should stay in its active
 * (grey dot, present-tense "Reading…") state while the query is still loading.
 *
 * Exported so Messages.tsx can compute this once per message and pass the
 * result as a boolean prop — avoids passing the full `renderableMessages` array
 * to each MessageRow (which React Compiler would pin in the fiber's memoCache,
 * accumulating every historical version of the array ≈ 1-2MB over a 7-turn session).
 */
export function hasContentAfterIndex(
  messages: RenderableMessage[],
  index: number,
  tools: Tools,
  streamingToolUseIDs: Set<string>,
): boolean {
  for (let i = index + 1; i < messages.length; i++) {
    const msg = messages[i]
    if (msg?.type === 'assistant') {
      const content = firstBlock(msg.message.content)
      if (
        content?.type === 'thinking' ||
        content?.type === 'redacted_thinking'
      ) {
        continue
      }
      if (content?.type === 'tool_use') {
        if (
          getSearchExtraToolsOrReadInfo(content.name, content.input, tools)
            .isCollapsible
        ) {
          continue
        }
        // Non-collapsible tool uses appear in syntheticStreamingToolUseMessages
        // before their ID is added to inProgressToolUseIDs. Skip while streaming
        // to avoid briefly finalizing the read group.
        if (streamingToolUseIDs.has(content.id)) {
          continue
        }
      }
      return true
    }
    if (msg?.type === 'system' || msg?.type === 'attachment') {
      continue
    }
    // Tool results arrive while the collapsed group is still being built
    if (msg?.type === 'user') {
      const content = firstBlock(msg.message.content)
      if (content?.type === 'tool_result') {
        continue
      }
    }
    // Collapsible grouped_tool_use messages arrive transiently before being
    // merged into the current collapsed group on the next render cycle
    if (msg?.type === 'grouped_tool_use') {
      const firstInput = firstBlock(msg.messages[0]?.message.content)
      const input =
        firstInput && 'input' in firstInput ? firstInput.input : undefined
      if (
        getSearchExtraToolsOrReadInfo(msg.toolName, input, tools).isCollapsible
      ) {
        continue
      }
    }
    return true
  }
  return false
}

/**
 * Checks if a message is "streaming" - i.e., its content may still be changing.
 * Exported for testing.
 */
export function isMessageStreaming(
  msg: RenderableMessage,
  streamingToolUseIDs: Set<string>,
): boolean {
  if (msg.type === 'grouped_tool_use') {
    return msg.messages.some(m => {
      const content = firstBlock(m.message.content)
      return content?.type === 'tool_use' && streamingToolUseIDs.has(content.id)
    })
  }
  if (msg.type === 'collapsed_read_search') {
    const toolIds = getToolUseIdsFromCollapsedGroup(msg)
    return toolIds.some(id => streamingToolUseIDs.has(id))
  }
  const toolUseID = getToolUseID(msg)
  return !!toolUseID && streamingToolUseIDs.has(toolUseID)
}

/**
 * Checks if all tools in a message are resolved.
 * Exported for testing.
 */
export function allToolsResolved(
  msg: RenderableMessage,
  resolvedToolUseIDs: Set<string>,
): boolean {
  if (msg.type === 'grouped_tool_use') {
    return msg.messages.every(m => {
      const content = firstBlock(m.message.content)
      return content?.type === 'tool_use' && resolvedToolUseIDs.has(content.id)
    })
  }
  if (msg.type === 'collapsed_read_search') {
    const toolIds = getToolUseIdsFromCollapsedGroup(msg)
    return toolIds.every(id => resolvedToolUseIDs.has(id))
  }
  if (msg.type === 'assistant') {
    const block = firstBlock(msg.message.content)
    if (block?.type === 'server_tool_use') {
      return resolvedToolUseIDs.has(block.id)
    }
  }
  const toolUseID = getToolUseID(msg)
  return !toolUseID || resolvedToolUseIDs.has(toolUseID)
}

/** Animate a tool only when it is running. Plain text can always animate. */
export function shouldAnimateMessage(
  msg: RenderableMessage,
  inProgressToolUseIDs: Set<string>,
): boolean {
  if (msg.type === 'grouped_tool_use') {
    return isMessageStreaming(msg, inProgressToolUseIDs)
  }
  if (msg.type === 'collapsed_read_search') {
    return hasAnyToolInProgress(msg, inProgressToolUseIDs)
  }
  const toolUseID = getToolUseID(msg)
  return !toolUseID || inProgressToolUseIDs.has(toolUseID)
}

export function shouldRenderStatically(
  message: RenderableMessage,
  streamingToolUseIDs: Set<string>,
  inProgressToolUseIDs: Set<string>,
  siblingToolUseIDs: ReadonlySet<string>,
  screen: Screen,
  lookups: MessageLookups,
): boolean {
  if (screen === 'transcript') {
    return true
  }
  switch (message.type) {
    case 'attachment':
    case 'user':
    case 'assistant': {
      if (message.type === 'assistant') {
        const block = firstBlock(message.message.content)
        if (block?.type === 'server_tool_use') {
          return lookups.resolvedToolUseIDs.has(block.id)
        }
      }
      const toolUseID = getToolUseID(message)
      if (!toolUseID) {
        return true
      }
      if (streamingToolUseIDs.has(toolUseID)) {
        return false
      }
      if (inProgressToolUseIDs.has(toolUseID)) {
        return false
      }

      // Check if there are any unresolved PostToolUse hooks for this tool use
      // If so, keep the message transient so the HookProgressMessage can update
      if (hasUnresolvedHooksFromLookup(toolUseID, 'PostToolUse', lookups)) {
        return false
      }

      return every(siblingToolUseIDs, lookups.resolvedToolUseIDs)
    }
    case 'system': {
      // api errors always render dynamically, since we hide
      // them as soon as we see another non-error message.
      return message.subtype !== 'api_error'
    }
    case 'grouped_tool_use':
      return allToolsResolved(message, lookups.resolvedToolUseIDs)
    case 'collapsed_read_search': {
      // In prompt mode, never mark as static to prevent flicker between API turns
      // (In transcript mode, we already returned true at the top of this function)
      return false
    }
    default:
      return true
  }
}
