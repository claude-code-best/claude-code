import { beforeAll, describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { cli, ensureBundle, isolatedProject, invoke } from './harness.js'

beforeAll(ensureBundle, 120_000)

const gemini = {
  name: 'Gemini',
  model: 'gemini-loopback',
  path: '/v1/models/gemini-loopback:streamGenerateContent?alt=sse',
  frames: [
    {
      candidates: [{ content: { role: 'model', parts: [{ text: 'Hello ' }] } }],
    },
    {
      candidates: [
        {
          content: { role: 'model', parts: [{ text: '世界' }] },
          finishReason: 'STOP',
        },
      ],
    },
  ],
  request: z
    .object({
      contents: z.array(
        z.object({
          role: z.string(),
          parts: z.array(z.object({ text: z.string() })),
        }),
      ),
    })
    .transform(value =>
      value.contents.flatMap(item => item.parts.map(part => part.text)),
    ),
}

const grok = {
  name: 'Grok',
  model: 'grok-loopback',
  path: '/v1/chat/completions',
  frames: [
    { role: 'assistant', content: 'Hello ' },
    { content: '世界' },
    {},
  ].map((delta, i) => ({
    id: 'chatcmpl-local',
    object: 'chat.completion.chunk',
    created: 1700000000,
    model: 'grok-loopback',
    choices: [{ index: 0, delta, finish_reason: i === 2 ? 'stop' : null }],
  })),
  request: z
    .object({
      model: z.literal('grok-loopback'),
      stream: z.literal(true),
      messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
    })
    .transform(value =>
      value.messages.map(item => JSON.stringify(item.content)),
    ),
}

describe('streamed protocol compatibility', () => {
  for (const { name, model, path, frames, request: requestSchema } of [
    gemini,
    grok,
  ]) {
    test(name +
      ' converts the request and relays UTF-8 SSE across byte boundaries', async () => {
      using project = isolatedProject()
      const requests: Array<{ method: string; path: string; body: string }> = []
      const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
          const url = new URL(request.url)
          const target = url.pathname + url.search
          requests.push({
            method: request.method,
            path: target,
            body: await request.text(),
          })
          if (target !== path) return new Response(null, { status: 404 })
          const payload =
            frames
              .map(frame => 'data: ' + JSON.stringify(frame) + '\n\n')
              .join('') + 'data: [DONE]\n\n'
          const bytes = new TextEncoder().encode(payload)
          const split = bytes.indexOf(0xe4) + 1
          return new Response(
            new ReadableStream<Uint8Array>({
              async start(controller) {
                controller.enqueue(bytes.slice(0, split))
                await Bun.sleep(10)
                controller.enqueue(bytes.slice(split))
                controller.close()
              },
            }),
            { headers: { 'Content-Type': 'text/event-stream' } },
          )
        },
      })
      try {
        const prefix = name.toUpperCase()
        const result = await invoke(
          cli,
          project,
          [
            '-p',
            'Say hello',
            '--tools',
            '',
            '--model',
            model,
            '--output-format',
            'json',
            '--max-turns',
            '2',
            '--no-session-persistence',
            '--strict-mcp-config',
          ],
          {
            ANTHROPIC_API_KEY: 'sk-ant-offline',
            ANTHROPIC_BASE_URL: server.url.origin,
            ['CLAUDE_CODE_USE_' + prefix]: '1',
            [prefix + '_API_KEY']: 'sk-local',
            [prefix + '_MODEL']: model,
            [prefix + '_BASE_URL']: server.url.origin + '/v1',
          },
        )
        expect(result.exitCode, result.stderr + result.stdout).toBe(0)
        expect(requests.map(({ method, path }) => ({ method, path }))).toEqual([
          { method: 'POST', path },
        ])
        const messages = requestSchema.parse(
          JSON.parse(requests[0]?.body ?? 'null'),
        )
        expect(messages.join(' ')).toContain('Say hello')
        expect(JSON.parse(result.stdout)).toMatchObject({
          type: 'result',
          subtype: 'success',
          is_error: false,
          num_turns: 1,
          result: 'Hello 世界',
        })
      } finally {
        server.stop(true)
      }
    }, 30_000)
  }
})
