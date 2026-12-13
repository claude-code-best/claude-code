import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { ModelSetting } from 'src/utils/model/model.js'
import type { ModelStrings } from 'src/utils/model/modelStrings.js'
import type { SessionState } from './sessionState.js'
type State = Pick<
  SessionState,
  | 'afkModeHeaderLatched'
  | 'cacheEditingHeaderLatched'
  | 'cachedClaudeMdContent'
  | 'fastModeHeaderLatched'
  | 'initialMainLoopModel'
  | 'lastAPIRequest'
  | 'lastAPIRequestMessages'
  | 'lastApiCompletionTimestamp'
  | 'lastClassifierRequests'
  | 'lastEmittedDate'
  | 'lastMainRequestId'
  | 'mainLoopModelOverride'
  | 'modelStrings'
  | 'pendingPostCompaction'
  | 'promptCache1hAllowlist'
  | 'promptCache1hEligible'
  | 'promptId'
  | 'sdkBetas'
  | 'systemPromptSectionCache'
>
export function createModelState(state: State) {
  function getLastMainRequestId(): string | undefined {
    return state.lastMainRequestId
  }

  function setLastMainRequestId(requestId: string): void {
    state.lastMainRequestId = requestId
  }

  function getLastApiCompletionTimestamp(): number | null {
    return state.lastApiCompletionTimestamp
  }

  function setLastApiCompletionTimestamp(timestamp: number): void {
    state.lastApiCompletionTimestamp = timestamp
  }

  /** Mark that a compaction just occurred. The next API success event will
   *  include isPostCompaction=true, then the flag auto-resets. */
  function markPostCompaction(): void {
    state.pendingPostCompaction = true
  }

  /** Consume the post-compaction flag. Returns true once after compaction,
   *  then returns false until the next compaction. */
  function consumePostCompaction(): boolean {
    const was = state.pendingPostCompaction
    state.pendingPostCompaction = false
    return was
  }

  /**
   * Gets the model override set from the --model CLI flag or after the user
   * updates their configured model.
   */
  function getMainLoopModelOverride(): ModelSetting | undefined {
    return state.mainLoopModelOverride
  }

  function getInitialMainLoopModel(): ModelSetting {
    return state.initialMainLoopModel
  }

  function setMainLoopModelOverride(model: ModelSetting | undefined): void {
    state.mainLoopModelOverride = model
  }

  function setInitialMainLoopModel(model: ModelSetting): void {
    state.initialMainLoopModel = model
  }

  function getSdkBetas(): string[] | undefined {
    return state.sdkBetas
  }

  function setSdkBetas(betas: string[] | undefined): void {
    state.sdkBetas = betas
  }

  // You shouldn't use this directly. See src/utils/model/modelStrings.ts::getModelStrings()
  function getModelStrings(): ModelStrings | null {
    return state.modelStrings
  }

  // You shouldn't use this directly. See src/utils/model/modelStrings.ts
  function setModelStrings(modelStrings: ModelStrings): void {
    state.modelStrings = modelStrings
  }

  // Test utility function to reset model strings for re-initialization.
  // Separate from setModelStrings because we only want to accept 'null' in tests.
  function resetModelStringsForTestingOnly() {
    state.modelStrings = null
  }

  function setLastAPIRequest(
    params: Omit<BetaMessageStreamParams, 'messages'> | null,
  ): void {
    state.lastAPIRequest = params
  }

  function getLastAPIRequest(): Omit<
    BetaMessageStreamParams,
    'messages'
  > | null {
    return state.lastAPIRequest
  }

  function setLastAPIRequestMessages(
    messages: BetaMessageStreamParams['messages'] | null,
  ): void {
    state.lastAPIRequestMessages = messages
  }

  function getLastAPIRequestMessages():
    | BetaMessageStreamParams['messages']
    | null {
    return state.lastAPIRequestMessages
  }

  function setLastClassifierRequests(requests: unknown[] | null): void {
    state.lastClassifierRequests = requests
  }

  function getLastClassifierRequests(): unknown[] | null {
    return state.lastClassifierRequests
  }

  function setCachedClaudeMdContent(content: string | null): void {
    state.cachedClaudeMdContent = content
  }

  function getCachedClaudeMdContent(): string | null {
    return state.cachedClaudeMdContent
  }

  // System prompt section accessors

  function getSystemPromptSectionCache(): Map<string, string | null> {
    return state.systemPromptSectionCache
  }

  function setSystemPromptSectionCacheEntry(
    name: string,
    value: string | null,
  ): void {
    if (state.systemPromptSectionCache.size >= 100) {
      const firstKey = state.systemPromptSectionCache.keys().next().value
      if (firstKey !== undefined) {
        state.systemPromptSectionCache.delete(firstKey)
      }
    }
    state.systemPromptSectionCache.set(name, value)
  }

  function clearSystemPromptSectionState(): void {
    state.systemPromptSectionCache.clear()
  }

  // Last emitted date accessors (for detecting midnight date changes)

  function getLastEmittedDate(): string | null {
    return state.lastEmittedDate
  }

  function setLastEmittedDate(date: string | null): void {
    state.lastEmittedDate = date
  }

  function getPromptCache1hAllowlist(): string[] | null {
    return state.promptCache1hAllowlist
  }

  function setPromptCache1hAllowlist(allowlist: string[] | null): void {
    state.promptCache1hAllowlist = allowlist
  }

  function getPromptCache1hEligible(): boolean | null {
    return state.promptCache1hEligible
  }

  function setPromptCache1hEligible(eligible: boolean | null): void {
    state.promptCache1hEligible = eligible
  }

  function getAfkModeHeaderLatched(): boolean | null {
    return state.afkModeHeaderLatched
  }

  function setAfkModeHeaderLatched(v: boolean): void {
    state.afkModeHeaderLatched = v
  }

  function getFastModeHeaderLatched(): boolean | null {
    return state.fastModeHeaderLatched
  }

  function setFastModeHeaderLatched(v: boolean): void {
    state.fastModeHeaderLatched = v
  }

  function getCacheEditingHeaderLatched(): boolean | null {
    return state.cacheEditingHeaderLatched
  }

  function setCacheEditingHeaderLatched(v: boolean): void {
    state.cacheEditingHeaderLatched = v
  }

  /**
   * Reset beta header latches to null. Called on /clear and /compact so a
   * fresh conversation gets fresh header evaluation.
   */
  function clearBetaHeaderLatches(): void {
    state.afkModeHeaderLatched = null
    state.fastModeHeaderLatched = null
    state.cacheEditingHeaderLatched = null
  }

  function getPromptId(): string | null {
    return state.promptId
  }

  function setPromptId(id: string | null): void {
    state.promptId = id
  }

  return {
    getLastMainRequestId,
    setLastMainRequestId,
    getLastApiCompletionTimestamp,
    setLastApiCompletionTimestamp,
    markPostCompaction,
    consumePostCompaction,
    getMainLoopModelOverride,
    getInitialMainLoopModel,
    setMainLoopModelOverride,
    setInitialMainLoopModel,
    getSdkBetas,
    setSdkBetas,
    getModelStrings,
    setModelStrings,
    resetModelStringsForTestingOnly,
    setLastAPIRequest,
    getLastAPIRequest,
    setLastAPIRequestMessages,
    getLastAPIRequestMessages,
    setLastClassifierRequests,
    getLastClassifierRequests,
    setCachedClaudeMdContent,
    getCachedClaudeMdContent,
    getSystemPromptSectionCache,
    setSystemPromptSectionCacheEntry,
    clearSystemPromptSectionState,
    getLastEmittedDate,
    setLastEmittedDate,
    getPromptCache1hAllowlist,
    setPromptCache1hAllowlist,
    getPromptCache1hEligible,
    setPromptCache1hEligible,
    getAfkModeHeaderLatched,
    setAfkModeHeaderLatched,
    getFastModeHeaderLatched,
    setFastModeHeaderLatched,
    getCacheEditingHeaderLatched,
    setCacheEditingHeaderLatched,
    clearBetaHeaderLatches,
    getPromptId,
    setPromptId,
  }
}
