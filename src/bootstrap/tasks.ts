import type { SessionCronTask, InvokedSkillInfo } from './sessionState.js'
import type { SessionState } from './sessionState.js'
import type { RuntimePorts } from 'src/core/ports/runtime.js'
type State = Pick<
  SessionState,
  | 'hasExitedPlanMode'
  | 'invokedSkills'
  | 'lspRecommendationShownThisSession'
  | 'needsAutoModeExitAttachment'
  | 'needsPlanModeExitAttachment'
  | 'scheduledTasksEnabled'
  | 'sessionCronTasks'
  | 'sessionPersistenceDisabled'
  | 'sessionTrustAccepted'
>
export function createTasksState(state: State, clock: RuntimePorts['clock']) {
  function setScheduledTasksEnabled(enabled: boolean): void {
    state.scheduledTasksEnabled = enabled
  }

  function getScheduledTasksEnabled(): boolean {
    return state.scheduledTasksEnabled
  }

  function getSessionCronTasks(): SessionCronTask[] {
    return state.sessionCronTasks
  }

  function addSessionCronTask(task: SessionCronTask): void {
    state.sessionCronTasks.push(task)
  }

  /**
   * Returns the number of tasks actually removed. Callers use this to skip
   * downstream work (e.g. the disk read in removeCronTasks) when all ids
   * were accounted for here.
   */
  function removeSessionCronTasks(ids: readonly string[]): number {
    if (ids.length === 0) return 0
    const idSet = new Set(ids)
    const remaining = state.sessionCronTasks.filter(t => !idSet.has(t.id))
    const removed = state.sessionCronTasks.length - remaining.length
    if (removed === 0) return 0
    state.sessionCronTasks = remaining
    return removed
  }

  function setSessionTrustAccepted(accepted: boolean): void {
    state.sessionTrustAccepted = accepted
  }

  function getSessionTrustAccepted(): boolean {
    return state.sessionTrustAccepted
  }

  function setSessionPersistenceDisabled(disabled: boolean): void {
    state.sessionPersistenceDisabled = disabled
  }

  function isSessionPersistenceDisabled(): boolean {
    return state.sessionPersistenceDisabled
  }

  function hasExitedPlanModeInSession(): boolean {
    return state.hasExitedPlanMode
  }

  function setHasExitedPlanMode(value: boolean): void {
    state.hasExitedPlanMode = value
  }

  function needsPlanModeExitAttachment(): boolean {
    return state.needsPlanModeExitAttachment
  }

  function setNeedsPlanModeExitAttachment(value: boolean): void {
    state.needsPlanModeExitAttachment = value
  }

  function handlePlanModeTransition(fromMode: string, toMode: string): void {
    // If switching TO plan mode, clear any pending exit attachment
    // This prevents sending both plan_mode and plan_mode_exit when user toggles quickly
    if (toMode === 'plan' && fromMode !== 'plan') {
      state.needsPlanModeExitAttachment = false
    }

    // If switching out of plan mode, trigger the plan_mode_exit attachment
    if (fromMode === 'plan' && toMode !== 'plan') {
      state.needsPlanModeExitAttachment = true
    }
  }

  function needsAutoModeExitAttachment(): boolean {
    return state.needsAutoModeExitAttachment
  }

  function setNeedsAutoModeExitAttachment(value: boolean): void {
    state.needsAutoModeExitAttachment = value
  }

  function handleAutoModeTransition(fromMode: string, toMode: string): void {
    // Auto↔plan transitions are handled by prepareContextForPlanMode (auto may
    // stay active through plan if opted in) and ExitPlanMode (restores mode).
    // Skip both directions so this function only handles direct auto transitions.
    if (
      (fromMode === 'auto' && toMode === 'plan') ||
      (fromMode === 'plan' && toMode === 'auto')
    ) {
      return
    }
    const fromIsAuto = fromMode === 'auto'
    const toIsAuto = toMode === 'auto'

    // If switching TO auto mode, clear any pending exit attachment
    // This prevents sending both auto_mode and auto_mode_exit when user toggles quickly
    if (toIsAuto && !fromIsAuto) {
      state.needsAutoModeExitAttachment = false
    }

    // If switching out of auto mode, trigger the auto_mode_exit attachment
    if (fromIsAuto && !toIsAuto) {
      state.needsAutoModeExitAttachment = true
    }
  }

  // LSP plugin recommendation session tracking
  function hasShownLspRecommendationThisSession(): boolean {
    return state.lspRecommendationShownThisSession
  }

  function setLspRecommendationShownThisSession(value: boolean): void {
    state.lspRecommendationShownThisSession = value
  }

  function addInvokedSkill(
    skillName: string,
    skillPath: string,
    content: string,
    agentId: string | null = null,
  ): void {
    const key = `${agentId ?? ''}:${skillName}`
    state.invokedSkills.set(key, {
      skillName,
      skillPath,
      content,
      invokedAt: clock.nowMilliseconds(),
      agentId,
    })
  }

  function getInvokedSkillsForAgent(
    agentId: string | undefined | null,
  ): Map<string, InvokedSkillInfo> {
    const normalizedId = agentId ?? null
    const filtered = new Map<string, InvokedSkillInfo>()
    for (const [key, skill] of state.invokedSkills) {
      if (skill.agentId === normalizedId) {
        filtered.set(key, skill)
      }
    }
    return filtered
  }

  function clearInvokedSkills(preservedAgentIds?: ReadonlySet<string>): void {
    if (!preservedAgentIds || preservedAgentIds.size === 0) {
      state.invokedSkills.clear()
      return
    }
    for (const [key, skill] of state.invokedSkills) {
      if (skill.agentId === null || !preservedAgentIds.has(skill.agentId)) {
        state.invokedSkills.delete(key)
      }
    }
  }

  function clearInvokedSkillsForAgent(agentId: string): void {
    for (const [key, skill] of state.invokedSkills) {
      if (skill.agentId === agentId) {
        state.invokedSkills.delete(key)
      }
    }
  }

  return {
    setScheduledTasksEnabled,
    getScheduledTasksEnabled,
    getSessionCronTasks,
    addSessionCronTask,
    removeSessionCronTasks,
    setSessionTrustAccepted,
    getSessionTrustAccepted,
    setSessionPersistenceDisabled,
    isSessionPersistenceDisabled,
    hasExitedPlanModeInSession,
    setHasExitedPlanMode,
    needsPlanModeExitAttachment,
    setNeedsPlanModeExitAttachment,
    handlePlanModeTransition,
    needsAutoModeExitAttachment,
    setNeedsAutoModeExitAttachment,
    handleAutoModeTransition,
    hasShownLspRecommendationThisSession,
    setLspRecommendationShownThisSession,
    addInvokedSkill,
    getInvokedSkillsForAgent,
    clearInvokedSkills,
    clearInvokedSkillsForAgent,
  }
}
