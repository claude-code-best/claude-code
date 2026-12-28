import type { TaskType } from '../Task.js'
import type { AgentId } from './ids.js'
import type { AssistantMessage, NormalizedUserMessage } from './message.js'

type AgentProgress<Kind extends 'agent_progress' | 'skill_progress'> = {
  type: Kind
  agentId: AgentId
  prompt: string
  message: AssistantMessage | NormalizedUserMessage
}
export type AgentToolProgress = AgentProgress<'agent_progress'>
export type SkillToolProgress = AgentProgress<'skill_progress'>

type CommandProgress<Kind extends 'bash_progress' | 'powershell_progress'> = {
  type: Kind
  output: string
  fullOutput: string
  elapsedTimeSeconds: number
  totalLines: number
  totalBytes?: number
  taskId?: string
  timeoutMs?: number
}
export type BashProgress = CommandProgress<'bash_progress'>
export type PowerShellProgress = CommandProgress<'powershell_progress'>
export type ShellProgress = BashProgress | PowerShellProgress

export type MCPProgress = {
  type: 'mcp_progress'
  serverName: string
  toolName: string
  progress?: number
  total?: number
  progressMessage?: string
} & (
  | { status: 'started' }
  | { status: 'progress'; progress: number }
  | { status: 'completed' | 'failed'; elapsedTimeMs: number }
)

export type TaskOutputProgress = {
  type: 'waiting_for_task'
  taskDescription: string
  taskType: TaskType
}

export type WebSearchProgress =
  | { type: 'query_update'; query: string }
  | { type: 'search_results_received'; query: string; resultCount: number }

/** The native REPL is optional. The public fallback emits no progress. */
export type REPLToolProgress = never

export type ToolProgressData =
  | AgentToolProgress
  | SkillToolProgress
  | ShellProgress
  | MCPProgress
  | TaskOutputProgress
  | WebSearchProgress

/** SDK clients upsert workflow deltas by type + index, then group by phase. */
export type SdkWorkflowProgress = {
  type: string
  index: number
  phaseIndex?: number
  [key: string]: unknown
}
