import type { CanUseToolFn } from '../hooks/useCanUseTool.js'
import type {
  AssistantMessage,
  AttachmentMessage,
  Message,
  RequestStartEvent,
  StreamEvent,
  ToolUseSummaryMessage,
  UserMessage,
  TombstoneMessage,
} from '../types/message.js'
import type { QuerySource } from '../constants/querySource.js'
import type { QueryDeps } from './deps.js'

import type { ToolUseBlock } from '@anthropic-ai/sdk/resources/index.mjs'
import type { QueryChainTracking, ToolUseContext } from '../Tool.js'
import type { SystemPrompt } from '../utils/systemPromptType.js'
import type { AutoCompactTrackingState } from '../services/compact/autoCompact.js'
import type { PendingCacheEdits } from '../services/compact/microCompact.js'
import type { StreamingToolExecutor } from '../services/tools/StreamingToolExecutor.js'
import type { TurnProgress } from '../core/query/turnPolicy.js'
import type { Terminal } from '../core/query/transitions.js'
import type { QueryConfig } from './config.js'

export type QueryParams = {
  messages: Message[]
  systemPrompt: SystemPrompt
  userContext: { [k: string]: string }
  systemContext: { [k: string]: string }
  canUseTool: CanUseToolFn
  toolUseContext: ToolUseContext
  fallbackModel?: string
  querySource: QuerySource
  maxOutputTokensOverride?: number
  maxTurns?: number
  skipCacheWrite?: boolean
  // API task_budget (output_config.task_budget, beta task-budgets-2026-03-13).
  // Distinct from the tokenBudget +500k auto-continue feature. `total` is the
  // budget for the whole agentic turn; `remaining` is computed per iteration
  // from cumulative API usage. See configureTaskBudgetParams in claude.ts.
  taskBudget?: { total: number }
  deps?: QueryDeps
}

export type QueryEvent =
  | StreamEvent
  | RequestStartEvent
  | Message
  | TombstoneMessage
  | ToolUseSummaryMessage
export type QueryStep<T> = AsyncGenerator<QueryEvent, T>

/** Session owners supply the runner. Nested agents only know its contract. */
export type QueryRunner = (params: QueryParams) => QueryStep<Terminal>

export interface TurnState {
  messages: Message[]
  toolUseContext: ToolUseContext
  progress: TurnProgress
  tracking?: AutoCompactTrackingState
  pendingToolUseSummary?: Promise<ToolUseSummaryMessage | null>
  taskBudgetRemaining?: number
}

export interface QueryRuntime {
  readonly params: QueryParams
  readonly config: QueryConfig
  readonly deps: QueryDeps
}

export interface PreparedRequest extends TurnState {
  queryTracking: QueryChainTracking
  fullSystemPrompt: SystemPrompt
  pendingCacheEdits?: PendingCacheEdits
  mediaRecoveryEnabled: boolean
}

export interface ModelResponse {
  assistantMessages: AssistantMessage[]
  toolResults: (UserMessage | AttachmentMessage)[]
  toolUseBlocks: ToolUseBlock[]
  streamingToolExecutor: StreamingToolExecutor | null
}
