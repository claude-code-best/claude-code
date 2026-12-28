import { feature } from 'bun:bundle'
import { dirname } from 'node:path'
import type { UUID } from 'node:crypto'
import type { AgentDefinition } from '@claude-code-best/builtin-tools/tools/AgentTool/loadAgentsDir.js'
import { resumeConversation } from '../../application/repl/resume.js'
import {
  getOriginalCwd,
  setCostStateForRestore,
  switchSession,
} from '../../bootstrap/state.js'
import {
  getStoredSessionCosts,
  resetCostState,
  saveCurrentSessionCosts,
} from '../../cost-tracker.js'
import type { AppState } from '../../state/AppStateStore.js'
import { restoreRemoteAgentTasks } from '../../tasks/RemoteAgentTask/RemoteAgentTask.js'
import { asSessionId } from '../../types/ids.js'
import type { LogOption } from '../../types/logs.js'
import type { Message } from '../../types/message.js'
import { updateSessionName } from '../../utils/concurrentSessions.js'
import { deserializeMessages } from '../../utils/conversationRecovery.js'
import { copyFileHistoryForResume } from '../../utils/fileHistory.js'
import {
  executeSessionEndHooks,
  getSessionEndHookTimeoutMs,
} from '../../utils/hooks.js'
import type { SetAppState } from '../../utils/messageQueueManager.js'
import { createSystemMessage } from '../../utils/messages.js'
import { copyPlanForFork, copyPlanForResume } from '../../utils/plans.js'
import {
  computeStandaloneAgentContext,
  exitRestoredWorktree,
  restoreAgentFromSession,
  restoreSessionStateFromLog,
  restoreWorktreeForResume,
} from '../../utils/sessionRestore.js'
import { processSessionStartHooks } from '../../utils/sessionStart.js'
import {
  adoptResumedSessionFile,
  clearSessionMetadata,
  resetSessionFilePointer,
  restoreSessionMetadata,
  saveWorktreeState,
} from '../../utils/sessionStorage.js'
import { getCurrentWorktreeSession } from '../../utils/worktree.js'

type ResumeTarget = {
  readonly sessionId: UUID
  readonly log: LogOption
  readonly mode: 'resume' | 'fork'
}

type ResumeBindings = {
  getAppState(): AppState
  setAppState: SetAppState
  readonly initialAgent: AgentDefinition | undefined
  readonly currentAgent: AgentDefinition | undefined
  readonly model: string
  restoreContext(
    agent: AgentDefinition | undefined,
    messages: Message[],
    cwd: string,
  ): void
  resetTitle(): void
  restoreReplacements(messages: Message[]): void
  display(messages: Message[]): void
}

/** Bind interactive session services without importing React into the workflow. */
export function resumeFromLog(
  { sessionId, log, mode }: ResumeTarget,
  bindings: ResumeBindings,
): Promise<void> {
  const { setAppState, getAppState } = bindings
  const targetId = asSessionId(sessionId)
  return resumeConversation<
    Message,
    NonNullable<ReturnType<typeof getStoredSessionCosts>>
  >(mode, {
    readTranscript: () => deserializeMessages(log.messages),
    async alignMode(messages) {
      if (feature('COORDINATOR_MODE')) {
        const coordinator =
          require('../../coordinator/coordinatorMode.js') as typeof import('../../coordinator/coordinatorMode.js')
        const warning = coordinator.matchSessionMode(log.mode)
        if (!warning) return
        const { getAgentDefinitionsWithOverrides, getActiveAgentsFromList } =
          require('@claude-code-best/builtin-tools/tools/AgentTool/loadAgentsDir.js') as typeof import('@claude-code-best/builtin-tools/tools/AgentTool/loadAgentsDir.js')
        getAgentDefinitionsWithOverrides.cache.clear?.()
        const fresh = await getAgentDefinitionsWithOverrides(getOriginalCwd())
        setAppState(prev => ({
          ...prev,
          agentDefinitions: {
            ...fresh,
            activeAgents: getActiveAgentsFromList(fresh.allAgents),
          },
        }))
        messages.push(createSystemMessage(warning, 'warning'))
      }
    },
    endSession() {
      const timeoutMs = getSessionEndHookTimeoutMs()
      return executeSessionEndHooks('resume', {
        getAppState,
        setAppState,
        timeoutMs,
        signal: AbortSignal.timeout(timeoutMs),
      })
    },
    startSession: () =>
      processSessionStartHooks('resume', {
        sessionId,
        agentType: bindings.currentAgent?.agentType,
        model: bindings.model,
      }),
    copyPlan() {
      const copy = mode === 'fork' ? copyPlanForFork : copyPlanForResume
      void copy(log, targetId)
    },
    restoreContext(messages) {
      restoreSessionStateFromLog(log, setAppState)
      if (log.fileHistorySnapshots) void copyFileHistoryForResume(log)
      // Read after alignMode: switching modes changes available built-in agents.
      const { agentDefinition } = restoreAgentFromSession(
        log.agentSetting,
        bindings.initialAgent,
        getAppState().agentDefinitions,
      )
      setAppState(prev => ({
        ...prev,
        agent: agentDefinition?.agentType,
        standaloneAgentContext: computeStandaloneAgentContext(
          log.agentName,
          log.agentColor,
        ),
      }))
      void updateSessionName(log.agentName)
      bindings.restoreContext(
        agentDefinition,
        messages,
        log.projectPath ?? getOriginalCwd(),
      )
    },
    readTargetCosts: () => getStoredSessionCosts(sessionId),
    saveCurrentCosts: saveCurrentSessionCosts,
    resetCosts: resetCostState,
    async switchSession() {
      switchSession(targetId, log.fullPath ? dirname(log.fullPath) : null)
      const { renameRecordingForSession } = await import(
        '../../utils/asciicast.js'
      )
      await renameRecordingForSession()
      await resetSessionFilePointer()
    },
    restoreMetadata() {
      // restoreSessionMetadata sets truthy fields only. Clear old names first.
      clearSessionMetadata()
      restoreSessionMetadata(log)
      if (feature('GOAL') && log.goal) {
        const { hydrateGoalFromTranscript } =
          require('../../services/goal/goalStorage.js') as typeof import('../../services/goal/goalStorage.js')
        hydrateGoalFromTranscript(new Map([[sessionId, log.goal]]), sessionId)
      }
      bindings.resetTitle()
    },
    retainWorktree() {
      const worktree = getCurrentWorktreeSession()
      if (worktree) saveWorktreeState(worktree)
    },
    adoptWorktree() {
      // A previous /resume may have entered a different worktree.
      exitRestoredWorktree()
      restoreWorktreeForResume(log.worktreeSession)
      adoptResumedSessionFile()
      void restoreRemoteAgentTasks({
        abortController: new AbortController(),
        getAppState,
        setAppState,
      })
    },
    saveMode() {
      if (feature('COORDINATOR_MODE')) {
        const { saveMode } =
          require('../../utils/sessionStorage.js') as typeof import('../../utils/sessionStorage.js')
        const { isCoordinatorMode } =
          require('../../coordinator/coordinatorMode.js') as typeof import('../../coordinator/coordinatorMode.js')
        saveMode(isCoordinatorMode() ? 'coordinator' : 'normal')
      }
    },
    restoreCosts: setCostStateForRestore,
    restoreReplacements: bindings.restoreReplacements,
    display: bindings.display,
  })
}
