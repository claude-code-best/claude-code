import { expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { QueryEngine } from '../../QueryEngine.js'
import { installMacroFallback } from '../../entrypoints/runtime.js'
import {
  resetStateForTests,
  setOriginalCwd,
  setProjectRoot,
} from '../../bootstrap/state.js'
import { getDefaultAppState } from '../../state/AppStateStore.js'
import { createFileStateCacheWithSizeLimit } from '../../utils/fileStateCache.js'
import { createAssistantMessage } from '../../utils/messages.js'
import {
  clearSessionMessagesCache,
  flushSessionStorage,
  resetProjectForTesting,
  setSessionFileForTesting,
} from '../../utils/sessionStorage.js'
import type { SDKMessage } from '../../entrypoints/agentSdkTypes.js'

test('fallback removes partial replies from the next SDK turn and the local transcript', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'sdk-fallback-'))
  const path = join(cwd, 'session.jsonl')
  const oldCwd = process.cwd()
  const hadMacro = Reflect.has(globalThis, 'MACRO')
  const settings = {
    CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
    CLAUDE_CONFIG_DIR: join(cwd, 'config'),
    CLAUDE_CODE_SIMPLE: '1',
    TEST_ENABLE_SESSION_PERSISTENCE: '1',
    CLAUDE_CODE_EAGER_FLUSH: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_SKIP_PROMPT_HISTORY: '0',
  }
  const previous = new Map(
    Object.keys(settings).map(key => [key, process.env[key]]),
  )
  try {
    Object.assign(process.env, settings)
    installMacroFallback()
    resetStateForTests()
    setOriginalCwd(cwd)
    setProjectRoot(cwd)
    resetProjectForTesting()
    setSessionFileForTesting(path)
    const partial = createAssistantMessage({ content: 'abandoned text' })
    const first = createAssistantMessage({ content: 'first answer' })
    const second = createAssistantMessage({ content: 'second answer' })
    const requests: string[][] = []
    let appState = getDefaultAppState()
    const engine = new QueryEngine({
      cwd,
      tools: [],
      commands: [],
      mcpClients: [],
      agents: [],
      customSystemPrompt: 'Test session',
      userSpecifiedModel: 'claude-sonnet-4-5-20250929',
      readFileCache: createFileStateCacheWithSizeLimit(2),
      canUseTool: async (_tool, input) => ({
        behavior: 'allow',
        updatedInput: input,
      }),
      getAppState: () => appState,
      setAppState: update => {
        appState = update(appState)
      },
      deps: {
        uuid: randomUUID,
        microcompact: async messages => ({ messages }),
        autocompact: async () => ({ wasCompacted: false }),
        async *callModel({ messages, options }) {
          requests.push(messages.map(message => message.uuid))
          if (requests.length === 1) {
            yield partial
            options.onStreamingFallback?.()
            yield first
          } else {
            yield second
          }
        },
      },
    })
    const results: SDKMessage[] = []
    for (const prompt of ['one', 'two']) {
      for await (const event of engine.submitMessage(prompt)) {
        if (event.type === 'result') results.push(event)
      }
    }
    await flushSessionStorage()
    expect(results.map(event => event.result)).toEqual([
      'first answer',
      'second answer',
    ])
    expect(requests).toHaveLength(2)
    expect(requests[1]).toContain(first.uuid)
    expect(requests[1]).not.toContain(partial.uuid)
    expect(
      engine
        .getMessages()
        .filter(message => message.type === 'assistant')
        .map(message => message.uuid),
    ).toEqual([first.uuid, second.uuid])
    const persisted = await readFile(path, 'utf8')
    expect(persisted).toContain(first.uuid)
    expect(persisted).toContain(second.uuid)
    expect(persisted).not.toContain(partial.uuid)
  } finally {
    await flushSessionStorage()
    resetProjectForTesting()
    clearSessionMessagesCache()
    process.chdir(oldCwd)
    resetStateForTests()
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    if (!hadMacro) Reflect.deleteProperty(globalThis, 'MACRO')
    await rm(cwd, { recursive: true, force: true, maxRetries: 5 })
  }
}, 15000)
