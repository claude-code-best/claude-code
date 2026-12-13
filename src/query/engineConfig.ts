import type { ContentBlockParam } from '@anthropic-ai/sdk/resources/messages.mjs'
import type { SDKStatus } from '../entrypoints/agentSdkTypes.js'
import type { Tools, ToolUseContext } from '../Tool.js'
import type { Message } from '../types/message.js'
import type { FileStateCache } from '../utils/fileStateCache.js'
import type { ThinkingConfig } from '../utils/thinking.js'
import type { Command } from '../commands.js'
import type { CanUseToolFn } from '../hooks/useCanUseTool.js'
import type { MCPServerConnection } from '../services/mcp/types.js'
import type { AppState } from '../state/AppState.js'
import type { AgentDefinition } from '@claude-code-best/builtin-tools/tools/AgentTool/loadAgentsDir.js'
import type { OrphanedPermission } from '../types/textInputTypes.js'
import type { QueryDeps } from './deps.js'

export type QueryEngineConfig = {
  /** Optional provider and compaction dependencies for embedding and replay. */
  deps?: QueryDeps
  cwd: string
  tools: Tools
  commands: Command[]
  mcpClients: MCPServerConnection[]
  agents: AgentDefinition[]
  canUseTool: CanUseToolFn
  getAppState: () => AppState
  setAppState: (f: (prev: AppState) => AppState) => void
  initialMessages?: Message[]
  readFileCache: FileStateCache
  customSystemPrompt?: string
  appendSystemPrompt?: string
  userSpecifiedModel?: string
  fallbackModel?: string
  thinkingConfig?: ThinkingConfig
  maxTurns?: number
  maxBudgetUsd?: number
  taskBudget?: { total: number }
  jsonSchema?: Record<string, unknown>
  verbose?: boolean
  replayUserMessages?: boolean
  /** Handler for URL elicitations triggered by MCP tool -32042 errors. */
  handleElicitation?: ToolUseContext['handleElicitation']
  includePartialMessages?: boolean
  setSDKStatus?: (status: SDKStatus) => void
  abortController?: AbortController
  orphanedPermission?: OrphanedPermission
  /**
   * Snip-boundary handler: receives each yielded system message plus the
   * current mutableMessages store. Returns undefined if the message is not a
   * snip boundary; otherwise returns the replayed snip result. Injected by
   * ask() when HISTORY_SNIP is enabled so feature-gated strings stay inside
   * the gated module (keeps QueryEngine free of excluded strings and testable
   * despite feature() returning false under bun test). SDK-only: the REPL
   * keeps full history for UI scrollback and projects on demand via
   * projectSnippedView; QueryEngine truncates here to bound memory in long
   * headless sessions (no UI to preserve).
   */
  snipReplay?: (
    yieldedSystemMsg: Message,
    store: Message[],
  ) => { messages: Message[]; executed: boolean } | undefined
}

export type AskOptions = Omit<
  QueryEngineConfig,
  'agents' | 'initialMessages' | 'readFileCache' | 'snipReplay'
> & {
  prompt: string | ContentBlockParam[]
  promptUuid?: string
  isMeta?: boolean
  agents?: QueryEngineConfig['agents']
  mutableMessages?: Message[]
  getReadFileCache: () => FileStateCache
  setReadFileCache: (cache: FileStateCache) => void
}
