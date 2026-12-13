import type { RuntimePorts } from 'src/core/ports/runtime.js'
import { createInitialState } from './initialState.js'
import { createIdentityState } from './identity.js'
import { createAccountingState } from './accounting.js'
import { createTelemetryState } from './telemetry.js'
import { createInteractionState } from './interaction.js'
import { createModelState } from './model.js'
import { createConfigurationState } from './configuration.js'
import { createTasksState } from './tasks.js'
import { createHooksState } from './hooks.js'

export function createSessionStore(
  runtime: RuntimePorts,
  resetSettingsCache: () => void,
) {
  const state = createInitialState(runtime)
  const identity = createIdentityState(state, runtime.ids)
  const accounting = createAccountingState(state, runtime.clock)
  const telemetry = createTelemetryState(state, runtime.clock, runtime.internal)
  const interaction = createInteractionState(state, runtime.clock)
  const model = createModelState(state)
  const configuration = createConfigurationState(state, resetSettingsCache)
  const tasks = createTasksState(state, runtime.clock)
  const hooks = createHooksState(state)
  return {
    identity,
    accounting,
    telemetry,
    interaction,
    model,
    configuration,
    tasks,
    hooks,
    reset() {
      Object.assign(state, createInitialState(runtime))
      identity.reset()
      accounting.reset()
      interaction.reset()
    },
  }
}
