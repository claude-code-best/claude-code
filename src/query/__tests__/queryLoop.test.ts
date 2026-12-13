import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { query, type QueryParams } from '../../query.js'
import { getDefaultAppState } from '../../state/AppStateStore.js'
import type { QueryDeps } from '../deps.js'
import type { QueryEvent } from '../types.js'
import { createFileStateCacheWithSizeLimit } from '../../utils/fileStateCache.js'
import {
  createAssistantAPIErrorMessage,
  createAssistantMessage,
  createUserMessage,
} from '../../utils/messages.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'
import { FallbackTriggeredError } from '../../services/api/withRetry.js'
import { selectableUserMessagesFilter } from '../userMessageSelection.js'
import { finalResult } from '../sdkResult.js'
import {
  createSubagentContext,
  runForkedAgent,
} from '../../utils/forkedAgent.js'
import { execAgentHook } from '../../utils/hooks/execAgentHook.js'
import { buildSideQuestionFallbackParams } from '../../utils/queryContext.js'
import { localCommandMessages } from '../sdkMessages.js'

const flags = [
  'CLAUDE_CODE_DISABLE_ATTACHMENTS',
  'CLAUDE_CODE_SIMPLE',
  'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
]
const saved = new Map<string, string | undefined>()
beforeEach(() => {
  for (const key of flags) {
    saved.set(key, process.env[key])
    process.env[key] = key === 'CLAUDE_CODE_MAX_OUTPUT_TOKENS' ? '8192' : '1'
  }
})
afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function queryParams(callModel: QueryDeps['callModel']): QueryParams {
  let appState = getDefaultAppState()
  return {
    messages: [createUserMessage({ content: 'test' })],
    systemPrompt: asSystemPrompt([]),
    userContext: {},
    systemContext: {},
    querySource: 'sdk',
    canUseTool: async (_tool, input) => ({
      behavior: 'allow',
      updatedInput: input,
    }),
    deps: {
      callModel,
      microcompact: async messages => ({ messages }),
      autocompact: async () => ({ wasCompacted: false }),
      uuid: randomUUID,
    },
    toolUseContext: {
      runQuery: query,
      options: {
        commands: [],
        debug: false,
        tools: [],
        verbose: false,
        mainLoopModel: 'claude-sonnet-4-5-20250929',
        thinkingConfig: { type: 'disabled' },
        mcpClients: [],
        mcpResources: {},
        isNonInteractiveSession: true,
        agentDefinitions: { activeAgents: [], allAgents: [] },
      },
      abortController: new AbortController(),
      readFileState: createFileStateCacheWithSizeLimit(3),
      getAppState: () => appState,
      setAppState: update => {
        appState = update(appState)
      },
      setInProgressToolUseIDs: () => {},
      setResponseLength: () => {},
      updateFileHistoryState: () => {},
      updateAttributionState: () => {},
      messages: [],
    },
  }
}

async function run(params: QueryParams) {
  const generator = query(params)
  const events: QueryEvent[] = []
  for (let count = 0; count < 50; count++) {
    const item = await generator.next()
    if (item.done) return { terminal: item.value, events }
    events.push(item.value)
  }
  await generator.return({ reason: 'aborted_streaming' })
  throw Error('query did not terminate')
}

describe('session-owned nested queries', () => {
  test('parallel side questions retain their own runner through nested agent forks', async () => {
    async function askSideQuestion(label: string) {
      const { toolUseContext: root, canUseTool } = queryParams(
        async function* () {},
      )
      const answer = createAssistantMessage({ content: label })
      const seen: QueryParams[] = []
      const params = await buildSideQuestionFallbackParams({
        runQuery: async function* (request) {
          seen.push(request)
          yield answer
          return { reason: 'completed' }
        },
        tools: [],
        commands: [],
        mcpClients: [],
        messages: [],
        readFileState: root.readFileState,
        getAppState: root.getAppState,
        setAppState: root.setAppState,
        customSystemPrompt: 'side question',
        appendSystemPrompt: undefined,
        thinkingConfig: { type: 'disabled' },
        agents: [],
      })
      const parent = createSubagentContext(params.toolUseContext)
      const result = await runForkedAgent({
        cacheSafeParams: { ...params, toolUseContext: parent },
        canUseTool,
        querySource: label,
        forkLabel: label,
        promptMessages: [createUserMessage({ content: label })],
        skipTranscript: true,
      })
      expect(result.messages).toEqual([answer])
      expect(seen.map(request => request.querySource)).toEqual([label])
      const child = seen[0]!.toolUseContext
      expect(child.runQuery).toBe(params.toolUseContext.runQuery)
      expect(child.readFileState).not.toBe(parent.readFileState)
      expect(child.abortController).not.toBe(parent.abortController)
    }
    await Promise.all([askSideQuestion('left'), askSideQuestion('right')])
  })

  test('agent hooks run on the parent runner with isolated cancellation', async () => {
    const { toolUseContext: parent } = queryParams(async function* () {})
    const signals: AbortSignal[] = []
    parent.runQuery = async function* ({ toolUseContext }) {
      signals.push(toolUseContext.abortController.signal)
      yield {
        type: 'attachment',
        uuid: randomUUID(),
        attachment: { type: 'structured_output', data: { ok: true } },
      }
      return { reason: 'completed' }
    }
    const result = await execAgentHook(
      { type: 'agent', prompt: 'verify', model: parent.options.mainLoopModel },
      'test hook',
      'Stop',
      '{}',
      parent.abortController.signal,
      parent,
      undefined,
      [],
    )
    expect(result.outcome).toBe('success')
    expect(signals.map(signal => signal.aborted)).toEqual([true])
    expect(parent.abortController.signal.aborted).toBe(false)
  })
})

describe('query with an injected model stream', () => {
  test('withholds truncation until exactly three recovery requests fail', async () => {
    const lengths: number[] = []
    const params = queryParams(async function* ({ messages }) {
      lengths.push(messages.length)
      yield createAssistantAPIErrorMessage({
        content: 'truncated',
        apiError: 'max_output_tokens',
      })
    })
    const { events, terminal } = await run(params)
    expect(lengths).toEqual([1, 3, 5, 7])
    expect(events.filter(event => event.type === 'assistant')).toHaveLength(1)
    expect(terminal).toEqual({
      reason: 'model_error',
      error: 'max_output_tokens',
    })
  })

  test('discards the old partial reply once and keeps every fallback block', async () => {
    const orphan = createAssistantMessage({ content: 'partial' })
    const first = createAssistantMessage({ content: 'replacement' })
    const end = createAssistantMessage({ content: 'complete' })
    const { events, terminal } = await run(
      queryParams(async function* ({ options }) {
        yield orphan
        options.onStreamingFallback?.()
        yield first
        yield end
        yield { type: 'stream_event', event: { type: 'message_stop' } }
      }),
    )
    expect(events.filter(event => event.type === 'tombstone')).toEqual([
      { type: 'tombstone', message: orphan },
    ])
    expect(events.filter(event => event.type === 'assistant')).toEqual([
      orphan,
      first,
      end,
    ])
    expect(terminal.reason).toBe('completed')
  })

  test('fallback failure cannot retry the same model forever', async () => {
    const models: string[] = []
    const params = queryParams(async function* ({ options }) {
      models.push(options.model)
      if (models.length > 2) {
        yield createAssistantMessage({ content: 'unexpected retry' })
        return
      }
      throw new FallbackTriggeredError(options.model, 'fallback')
    })
    params.fallbackModel = 'fallback'
    const { terminal } = await run(params)
    expect(models).toEqual(['claude-sonnet-4-5-20250929', 'fallback'])
    expect(terminal.reason).toBe('model_error')
  })

  test('abort while streaming supplies the missing tool result and no follow-up request', async () => {
    let calls = 0
    const params = queryParams(async function* () {
      calls++
      yield {
        type: 'assistant',
        uuid: randomUUID(),
        message: {
          content: [
            { type: 'tool_use', name: 'Read', id: 'cancelled', input: {} },
          ],
        },
      }
      params.toolUseContext.abortController.abort('interrupt')
    })
    const { events, terminal } = await run(params)
    expect(calls).toBe(1)
    expect(terminal.reason).toBe('aborted_streaming')
    expect(events.filter(event => event.type === 'user')).toMatchObject([
      {
        message: {
          content: [
            { type: 'tool_result', is_error: true, tool_use_id: 'cancelled' },
          ],
        },
      },
    ])
  })
})

describe('headless output', () => {
  test('selection ignores generated text and local output still reaches the SDK', () => {
    const user = createUserMessage({ content: 'hello' })
    const command = createUserMessage({
      content: '<local-command-stdout>done</local-command-stdout>',
    })
    const meta = createUserMessage({ content: 'hidden', isMeta: true })
    const notification = createUserMessage({
      content: [{ type: 'text', text: '<task-notification>done' }],
    })
    const messages = [user, command, meta, notification]
    expect(messages.filter(selectableUserMessagesFilter)).toEqual([user])
    expect([...localCommandMessages(messages)]).toMatchObject([
      { type: 'user', uuid: command.uuid, isReplay: true },
    ])
  })

  test('trailing progress does not hide the answer and empty end_turn is legal', () => {
    const user = createUserMessage({ content: 'hello' })
    expect(finalResult([user], 'end_turn', undefined, undefined)).toMatchObject(
      { subtype: 'success', result: '' },
    )
    expect(finalResult([user], null, undefined, undefined)).toMatchObject({
      subtype: 'error_during_execution',
    })
    expect(
      finalResult(
        [
          user,
          createAssistantMessage({ content: 'done' }),
          { type: 'progress', uuid: randomUUID() },
        ],
        'end_turn',
        { answer: 42 },
        undefined,
      ),
    ).toEqual({
      subtype: 'success',
      result: 'done',
      is_error: false,
      structured_output: { answer: 42 },
    })
  })
})
