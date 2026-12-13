import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { z } from 'zod'
import { cli, ensureBundle, isolatedProject, invoke } from './harness.js'

beforeAll(ensureBundle, 120_000)
const model = 'claude-sonnet-4-6'
const options = [
  '--output-format',
  'json',
  '--max-turns',
  '3',
  '--no-session-persistence',
  '--strict-mcp-config',
]
const envelope = z.object({
  model: z.string(),
  stream: z.literal(true),
  messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
})
const toolResult = z
  .array(
    z.object({
      type: z.literal('tool_result'),
      tool_use_id: z.literal('toolu_local'),
      content: z.string(),
      is_error: z.boolean().optional(),
    }),
  )
  .length(1)
const eventHeaders = { 'Content-Type': 'text/event-stream' }

function anthropicEvents(file: string, first: boolean, text: string) {
  const message = {
    id: first ? 'msg_first' : 'msg_last',
    type: 'message',
    role: 'assistant',
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 44, output_tokens: 1 },
  }
  const events = [
    { type: 'message_start', message },
    {
      type: 'content_block_start',
      index: 0,
      content_block: first
        ? { type: 'tool_use', id: 'toolu_local', name: 'Read', input: {} }
        : { type: 'text', text: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: first
        ? {
            type: 'input_json_delta',
            partial_json: JSON.stringify({ file_path: file }),
          }
        : { type: 'text_delta', text },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: {
        stop_reason: first ? 'tool_use' : 'end_turn',
        stop_sequence: null,
      },
      usage: { output_tokens: 7 },
    },
    { type: 'message_stop' },
  ]
  return events
    .map(
      event =>
        'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n',
    )
    .join('')
}

function openAIEvents() {
  const deltas = [
    { role: 'assistant', content: 'Hello ' },
    { content: '世界' },
    {},
  ]
  return (
    deltas
      .map((delta, i) => {
        const chunk = {
          id: 'chatcmpl-e2e',
          object: 'chat.completion.chunk',
          model: 'e2e-openai',
          created: 1700000000,
          choices: [
            { index: 0, delta, finish_reason: i === 2 ? 'stop' : null },
          ],
        }
        return 'data: ' + JSON.stringify(chunk) + '\n\n'
      })
      .join('') + 'data: [DONE]\n\n'
  )
}

// Only the provider is a fixture. Run parsing, the real tool, its permission
// policy and the second request in the built CLI's own process.
function fixture(path: string, respond: (n: number) => string) {
  const requests: unknown[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname !== path || request.method !== 'POST')
        return new Response(null, { status: 404 })
      requests.push(await request.json())
      return new Response(respond(requests.length), { headers: eventHeaders })
    },
  })
  return {
    requests,
    origin: server.url.origin,
    env: {
      ANTHROPIC_API_KEY: 'sk-ant-offline',
      ANTHROPIC_BASE_URL: server.url.origin,
    },
    [Symbol.dispose]() {
      server.stop(true)
    },
  }
}

describe('Real agent with loopback provider', () => {
  for (const allowed of [true, false]) {
    test('Read ' +
      (allowed
        ? 'returns actual file contents'
        : 'is denied without disclosing file contents'), async () => {
      using project = isolatedProject()
      const file = join(project.cwd, 'example.txt')
      const secret = crypto.randomUUID()
      await Bun.write(file, secret + '\n')
      const reply = allowed ? 'Read completed' : 'Read unavailable'
      using endpoint = fixture('/v1/messages', n =>
        anthropicEvents(file, n === 1, reply),
      )
      const result = await invoke(
        cli,
        project,
        [
          '-p',
          'Read example.txt and reply',
          allowed ? '--allowedTools' : '--disallowedTools',
          'Read',
          '--tools',
          'Read',
          '--model',
          model,
          ...options,
        ],
        endpoint.env,
      )
      expect(result.exitCode, result.stderr).toBe(0)
      expect(endpoint.requests).toHaveLength(2)
      const initial = envelope.parse(endpoint.requests[0])
      expect(initial.model).toBe(model)
      expect(JSON.stringify(initial.messages)).toContain(
        'Read example.txt and reply',
      )
      expect(JSON.stringify(initial.messages)).not.toContain(secret)
      const followup = envelope.parse(endpoint.requests[1])
      const [observation] = toolResult.parse(followup.messages.at(-1)?.content)
      if (allowed) {
        expect(observation?.is_error).not.toBe(true)
        expect(observation?.content).toContain(secret)
      } else {
        expect(observation?.is_error).toBe(true)
        expect(observation?.content).toContain('No such tool available: Read')
        expect(JSON.stringify(followup.messages)).not.toContain(secret)
      }
      expect(JSON.parse(result.stdout)).toMatchObject({
        type: 'result',
        subtype: 'success',
        is_error: false,
        num_turns: 2,
        result: reply,
        stop_reason: 'end_turn',
      })
    }, 30_000)
  }

  test('OpenAI-compatible provider assembles mixed-language SSE text', async () => {
    using project = isolatedProject()
    using endpoint = fixture('/v1/chat/completions', openAIEvents)
    const result = await invoke(
      cli,
      project,
      ['-p', 'Say hello', '--tools', '', '--model', 'e2e-openai', ...options],
      {
        ...endpoint.env,
        CLAUDE_CODE_USE_OPENAI: '1',
        OPENAI_API_KEY: 'sk-offline',
        OPENAI_BASE_URL: endpoint.origin + '/v1',
        OPENAI_MODEL: 'e2e-openai',
      },
    )
    expect(result.exitCode, result.stderr).toBe(0)
    expect(endpoint.requests).toHaveLength(1)
    const request = envelope.parse(endpoint.requests[0])
    expect(request.model).toBe('e2e-openai')
    expect(JSON.stringify(request.messages)).toContain('Say hello')
    expect(JSON.parse(result.stdout)).toMatchObject({
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 1,
      result: 'Hello 世界',
      stop_reason: 'end_turn',
    })
  }, 30_000)
})
