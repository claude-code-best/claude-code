import { feature } from 'bun:bundle'
import type { Message } from '../types/message.js'
import type { QueryEngineConfig } from './engineConfig.js'
import type { ProcessUserInputContext } from '../utils/processUserInput/processUserInput.js'
import { loadMemoryPrompt } from '../memdir/memdir.js'
import { hasAutoMemPathOverride } from '../memdir/paths.js'

import { getGlobalConfig } from '../utils/config.js'
import { headlessProfilerCheckpoint } from '../utils/headlessProfiler.js'
import {
  getMainLoopModel,
  parseUserSpecifiedModel,
} from '../utils/model/model.js'
import { fetchSystemPromptParts } from '../utils/queryContext.js'
import { asSystemPrompt } from '../utils/systemPromptType.js'
import { resolveThemeSetting } from '../utils/systemTheme.js'
import {
  shouldEnableThinkingByDefault,
  type ThinkingConfig,
} from '../utils/thinking.js'
import {
  getScratchpadDir,
  isScratchpadEnabled,
} from '../utils/permissions/filesystem.js'
// Dead code elimination: conditional import for coordinator mode
/* eslint-disable @typescript-eslint/no-require-imports */
const getCoordinatorUserContext: (
  mcpClients: ReadonlyArray<{ name: string }>,
  scratchpadDir?: string,
) => { [k: string]: string } = feature('COORDINATOR_MODE')
  ? require('../coordinator/coordinatorMode.js').getCoordinatorUserContext
  : () => ({})
/* eslint-enable @typescript-eslint/no-require-imports */

export async function resolveEnginePrompt(
  config: QueryEngineConfig,
  initialAppState: ReturnType<QueryEngineConfig['getAppState']>,
) {
  const {
    userSpecifiedModel,
    thinkingConfig,
    customSystemPrompt,
    appendSystemPrompt,
    tools,
    mcpClients,
  } = config
  const initialMainLoopModel = userSpecifiedModel
    ? parseUserSpecifiedModel(userSpecifiedModel)
    : getMainLoopModel()

  const initialThinkingConfig: ThinkingConfig = thinkingConfig
    ? thinkingConfig
    : shouldEnableThinkingByDefault() !== false
      ? { type: 'adaptive' }
      : { type: 'disabled' }

  headlessProfilerCheckpoint('before_getSystemPrompt')
  // Narrow once so TS tracks the type through the conditionals below.
  const customPrompt =
    typeof customSystemPrompt === 'string' ? customSystemPrompt : undefined
  const {
    defaultSystemPrompt,
    userContext: baseUserContext,
    systemContext,
  } = await fetchSystemPromptParts({
    tools,
    mainLoopModel: initialMainLoopModel,
    additionalWorkingDirectories: Array.from(
      initialAppState.toolPermissionContext.additionalWorkingDirectories.keys(),
    ),
    mcpClients,
    customSystemPrompt: customPrompt,
  })
  headlessProfilerCheckpoint('after_getSystemPrompt')
  const userContext = {
    ...baseUserContext,
    ...getCoordinatorUserContext(
      mcpClients,
      isScratchpadEnabled() ? getScratchpadDir() : undefined,
    ),
  }

  // When an SDK caller provides a custom system prompt AND has set
  // CLAUDE_COWORK_MEMORY_PATH_OVERRIDE, inject the memory-mechanics prompt.
  // The env var is an explicit opt-in signal — the caller has wired up
  // a memory directory and needs Claude to know how to use it (which
  // Write/Edit tools to call, MEMORY.md filename, loading semantics).
  // The caller can layer their own policy text via appendSystemPrompt.
  const memoryMechanicsPrompt =
    customPrompt !== undefined && hasAutoMemPathOverride()
      ? await loadMemoryPrompt()
      : null

  const systemPrompt = asSystemPrompt([
    ...(customPrompt !== undefined ? [customPrompt] : defaultSystemPrompt),
    ...(memoryMechanicsPrompt ? [memoryMechanicsPrompt] : []),
    ...(appendSystemPrompt ? [appendSystemPrompt] : []),
  ])

  return {
    initialMainLoopModel,
    initialThinkingConfig,
    systemPrompt,
    userContext,
    systemContext,
  }
}

/**
 * Prompt commands and model execution each receive a fresh context. Per-turn
 * discovery sets and the file cache must survive that handoff. Only prompt
 * commands can replace the mutable conversation store.
 */
export function createEngineContext(
  config: QueryEngineConfig,
  session: Pick<
    ProcessUserInputContext,
    | 'runQuery'
    | 'abortController'
    | 'readFileState'
    | 'loadedNestedMemoryPaths'
    | 'discoveredSkillNames'
  >,
  messages: Message[],
  mainLoopModel: string,
  thinkingConfig: ThinkingConfig,
  setMessages: ProcessUserInputContext['setMessages'] = () => {},
): ProcessUserInputContext {
  const {
    commands,
    tools,
    verbose = false,
    mcpClients,
    customSystemPrompt,
    appendSystemPrompt,
    agents = [],
    maxBudgetUsd,
    getAppState,
    setAppState,
    setSDKStatus,
    handleElicitation,
  } = config
  return {
    ...session,
    messages,
    setMessages,
    handleElicitation,
    onChangeAPIKey: () => {},
    options: {
      commands,
      debug: false, // we use stdout, so don't want to clobber it
      tools,
      verbose,
      mainLoopModel,
      thinkingConfig,
      mcpClients,
      mcpResources: {},
      ideInstallationStatus: null,
      isNonInteractiveSession: true,
      customSystemPrompt,
      appendSystemPrompt,
      agentDefinitions: { activeAgents: agents, allAgents: [] },
      theme: resolveThemeSetting(getGlobalConfig().theme),
      maxBudgetUsd,
    },
    getAppState,
    setAppState,

    nestedMemoryAttachmentTriggers: new Set<string>(),
    dynamicSkillDirTriggers: new Set<string>(),
    setInProgressToolUseIDs: () => {},
    setResponseLength: () => {},
    updateFileHistoryState: updater => {
      setAppState(prev => {
        const updated = updater(prev.fileHistory)
        if (updated === prev.fileHistory) return prev
        return { ...prev, fileHistory: updated }
      })
    },
    updateAttributionState: updater => {
      setAppState(prev => {
        const updated = updater(prev.attribution)
        if (updated === prev.attribution) return prev
        return { ...prev, attribution: updated }
      })
    },
    setSDKStatus,
  }
}
