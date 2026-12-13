import type { SessionState } from './sessionState.js'
import type { RuntimePorts } from 'src/core/ports/runtime.js'
type State = Pick<SessionState, 'lastInteractionTime'>
export function createInteractionState(
  state: State,
  clock: RuntimePorts['clock'],
) {
  /**
   * Marks that an interaction occurred.
   *
   * By default the actual clock.nowMilliseconds() call is deferred until the next Ink render
   * frame (via flushInteractionTime()) so we avoid calling clock.nowMilliseconds() on every
   * single keypress.
   *
   * Pass `immediate = true` when calling from React useEffect callbacks or
   * other code that runs *after* the Ink render cycle has already flushed.
   * Without it the timestamp stays stale until the next render, which may never
   * come if the user is idle (e.g. permission dialog waiting for input).
   */
  let interactionTimeDirty = false

  function updateLastInteractionTime(immediate?: boolean): void {
    if (immediate) {
      flushInteractionTime_inner()
    } else {
      interactionTimeDirty = true
    }
  }

  /**
   * If an interaction was recorded since the last flush, update the timestamp
   * now. Called by Ink before each render cycle so we batch many keypresses into
   * a single clock.nowMilliseconds() call.
   */
  function flushInteractionTime(): void {
    if (interactionTimeDirty) {
      flushInteractionTime_inner()
    }
  }

  function flushInteractionTime_inner(): void {
    state.lastInteractionTime = clock.nowMilliseconds()
    interactionTimeDirty = false
  }

  function getLastInteractionTime(): number {
    return state.lastInteractionTime
  }

  // Scroll drain suspension — background intervals check this before doing work
  // so they don't compete with scroll frames for the event loop. Set by
  // ScrollBox scrollBy/scrollTo, cleared SCROLL_DRAIN_IDLE_MS after the last
  // scroll event. Module-scope (not in STATE) — ephemeral hot-path flag, no
  // test-reset needed since the debounce timer self-clears.
  let scrollDraining = false
  const SCROLL_DRAIN_IDLE_MS = 150

  /** True while scroll is actively draining (within 150ms of last event).
   *  Intervals should early-return when this is set — the work picks up next
   *  tick after scroll settles. */
  function getIsScrollDraining(): boolean {
    return scrollDraining
  }

  /** Await this before expensive one-shot work (network, subprocess) that could
   *  coincide with scroll. Resolves immediately if not scrolling; otherwise
   *  polls at the idle interval until the flag clears. */
  async function waitForScrollIdle(): Promise<void> {
    while (scrollDraining) {
      // bootstrap-isolation forbids importing sleep() from src/utils/
      // eslint-disable-next-line no-restricted-syntax
      await new Promise(r => setTimeout(r, SCROLL_DRAIN_IDLE_MS).unref?.())
    }
  }

  return {
    updateLastInteractionTime,
    flushInteractionTime,
    getLastInteractionTime,
    getIsScrollDraining,
    waitForScrollIdle,
    reset() {
      interactionTimeDirty = false
    },
  }
}
