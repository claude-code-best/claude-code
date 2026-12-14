import type { HookEvent } from 'src/entrypoints/agentSdkTypes.js'
import type { RegisteredHookMatcher } from './sessionState.js'
import type { SessionState } from './sessionState.js'
type State = Pick<SessionState, 'initJsonSchema' | 'registeredHooks'>
export function createHooksState(state: State) {
  // SDK init event state
  function setInitJsonSchema(schema: Record<string, unknown>): void {
    state.initJsonSchema = schema
  }

  function getInitJsonSchema(): Record<string, unknown> | null {
    return state.initJsonSchema
  }

  function registerHookCallbacks(
    hooks: Partial<Record<HookEvent, RegisteredHookMatcher[]>>,
  ): void {
    if (!state.registeredHooks) {
      state.registeredHooks = {}
    }

    // `registerHookCallbacks` may be called multiple times, so we need to merge (not overwrite)
    for (const [event, matchers] of Object.entries(hooks)) {
      const eventKey = event as HookEvent
      if (!state.registeredHooks[eventKey]) {
        state.registeredHooks[eventKey] = []
      }
      state.registeredHooks[eventKey]!.push(...(matchers ?? []))
    }
  }

  function getRegisteredHooks(): Partial<
    Record<HookEvent, RegisteredHookMatcher[]>
  > | null {
    return state.registeredHooks
  }

  function clearRegisteredPluginHooks(): void {
    if (!state.registeredHooks) {
      return
    }

    const filtered: Partial<Record<HookEvent, RegisteredHookMatcher[]>> = {}
    for (const [event, matchers] of Object.entries(state.registeredHooks)) {
      // Keep only callback hooks (those without pluginRoot)
      const callbackHooks = (matchers ?? []).filter(m => !('pluginRoot' in m))
      if (callbackHooks.length > 0) {
        filtered[event as HookEvent] = callbackHooks
      }
    }

    state.registeredHooks = Object.keys(filtered).length > 0 ? filtered : null
  }

  function resetSdkInitState(): void {
    state.initJsonSchema = null
    state.registeredHooks = null
  }

  return {
    setInitJsonSchema,
    getInitJsonSchema,
    registerHookCallbacks,
    getRegisteredHooks,
    clearRegisteredPluginHooks,
    resetSdkInitState,
  }
}
