export const model = 'claude-sonnet-4-6'
const eventHeaders = { 'Content-Type': 'text/event-stream' }

export function anthropicEvents(text: string, readFile?: string) {
  const message = {
    id: readFile ? 'msg_first' : 'msg_last',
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
      content_block: readFile
        ? { type: 'tool_use', id: 'toolu_local', name: 'Read', input: {} }
        : { type: 'text', text: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: readFile
        ? {
            type: 'input_json_delta',
            partial_json: JSON.stringify({ file_path: readFile }),
          }
        : { type: 'text_delta', text },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: {
        stop_reason: readFile ? 'tool_use' : 'end_turn',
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

// Only the provider is a fixture. Run parsing, the real tool, its permission
// policy and the second request in the built CLI's own process.
export function fixture(path: string, respond: (n: number) => string) {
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
