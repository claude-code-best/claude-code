import { createSignal } from 'src/utils/signal.js'
import type { SessionId } from 'src/types/ids.js'
import { asSessionId } from 'src/types/ids.js'
import type { SessionState } from './sessionState.js'
import type { RuntimePorts } from 'src/core/ports/runtime.js'
type State = Pick<
  SessionState,
  | 'cwd'
  | 'directConnectServerUrl'
  | 'originalCwd'
  | 'parentSessionId'
  | 'planSlugCache'
  | 'projectRoot'
  | 'sessionCreatedTeams'
  | 'sessionId'
  | 'sessionProjectDir'
  | 'teleportedSessionInfo'
>
export function createIdentityState(state: State, ids: RuntimePorts['ids']) {
  function getSessionId(): SessionId {
    return state.sessionId
  }

  function regenerateSessionId(
    options: { setCurrentAsParent?: boolean } = {},
  ): SessionId {
    if (options.setCurrentAsParent) {
      state.parentSessionId = state.sessionId
    }
    // Drop the outgoing session's plan-slug entry so the Map doesn't
    // accumulate stale keys. Callers that need to carry the slug across
    // (REPL.tsx clearContext) read it before calling clearConversation.
    state.planSlugCache.delete(state.sessionId)
    // Regenerated sessions live in the current project: reset projectDir to
    // null so getTranscriptPath() derives from originalCwd.
    state.sessionId = asSessionId(ids.next())
    state.sessionProjectDir = null
    return state.sessionId
  }

  function getParentSessionId(): SessionId | undefined {
    return state.parentSessionId
  }

  /**
   * Atomically switch the active session. `sessionId` and `sessionProjectDir`
   * always change together — there is no separate setter for either, so they
   * cannot drift out of sync (CC-34).
   *
   * @param projectDir — directory containing `<sessionId>.jsonl`. Omit (or
   *   pass `null`) for sessions in the current project — the path will derive
   *   from originalCwd at read time. Pass `dirname(transcriptPath)` when the
   *   session lives in a different project directory (git worktrees,
   *   cross-project resume). Every call resets the project dir; it never
   *   carries over from the previous session.
   */
  function switchSession(
    sessionId: SessionId,
    projectDir: string | null = null,
  ): void {
    // Drop the outgoing session's plan-slug entry so the Map stays bounded
    // across repeated /resume. Only the current session's slug is ever read
    // (plans.ts getPlanSlug defaults to getSessionId()).
    state.planSlugCache.delete(state.sessionId)
    state.sessionId = sessionId
    state.sessionProjectDir = projectDir
    sessionSwitched.emit(sessionId)
  }

  const sessionSwitched = createSignal<[id: SessionId]>()

  /**
   * Register a callback that fires when switchSession changes the active
   * sessionId. bootstrap can't import listeners directly (DAG leaf), so
   * callers register themselves. concurrentSessions.ts uses this to keep the
   * PID file's sessionId in sync with --resume.
   */
  const onSessionSwitch = sessionSwitched.subscribe

  /**
   * Project directory the current session's transcript lives in, or `null` if
   * the session was created in the current project (common case — derive from
   * originalCwd). See `switchSession()`.
   */
  function getSessionProjectDir(): string | null {
    return state.sessionProjectDir
  }

  function getOriginalCwd(): string {
    return state.originalCwd
  }

  /**
   * Get the stable project root directory.
   * Unlike getOriginalCwd(), this is never updated by mid-session EnterWorktreeTool
   * (so skills/history stay stable when entering a throwaway worktree).
   * It IS set at startup by --worktree, since that worktree is the session's project.
   * Use for project identity (history, skills, sessions) not file operations.
   */
  function getProjectRoot(): string {
    return state.projectRoot
  }

  function setOriginalCwd(cwd: string): void {
    state.originalCwd = cwd.normalize('NFC')
  }

  /**
   * Only for --worktree startup flag. Mid-session EnterWorktreeTool must NOT
   * call this — skills/history should stay anchored to where the session started.
   */
  function setProjectRoot(cwd: string): void {
    state.projectRoot = cwd.normalize('NFC')
  }

  function getCwdState(): string {
    return state.cwd
  }

  function setCwdState(cwd: string): void {
    state.cwd = cwd.normalize('NFC')
  }

  function getDirectConnectServerUrl(): string | undefined {
    return state.directConnectServerUrl
  }

  function setDirectConnectServerUrl(url: string): void {
    state.directConnectServerUrl = url
  }

  function getPlanSlugCache(): Map<string, string> {
    return state.planSlugCache
  }

  function setPlanSlugCacheEntry(sessionId: string, slug: string): void {
    if (state.planSlugCache.size >= 50) {
      const firstKey = state.planSlugCache.keys().next().value
      if (firstKey !== undefined) {
        state.planSlugCache.delete(firstKey)
      }
    }
    state.planSlugCache.set(sessionId, slug)
  }

  function getSessionCreatedTeams(): Set<string> {
    return state.sessionCreatedTeams
  }

  // Teleported session tracking for reliability logging
  function setTeleportedSessionInfo(info: { sessionId: string | null }): void {
    state.teleportedSessionInfo = {
      isTeleported: true,
      hasLoggedFirstMessage: false,
      sessionId: info.sessionId,
    }
  }

  function getTeleportedSessionInfo(): {
    isTeleported: boolean
    hasLoggedFirstMessage: boolean
    sessionId: string | null
  } | null {
    return state.teleportedSessionInfo
  }

  function markFirstTeleportMessageLogged(): void {
    if (state.teleportedSessionInfo) {
      state.teleportedSessionInfo.hasLoggedFirstMessage = true
    }
  }

  return {
    getSessionId,
    regenerateSessionId,
    getParentSessionId,
    switchSession,
    onSessionSwitch,
    getSessionProjectDir,
    getOriginalCwd,
    getProjectRoot,
    setOriginalCwd,
    setProjectRoot,
    getCwdState,
    setCwdState,
    getDirectConnectServerUrl,
    setDirectConnectServerUrl,
    getPlanSlugCache,
    setPlanSlugCacheEntry,
    getSessionCreatedTeams,
    setTeleportedSessionInfo,
    getTeleportedSessionInfo,
    markFirstTeleportMessageLogged,
    reset() {
      sessionSwitched.clear()
    },
  }
}
