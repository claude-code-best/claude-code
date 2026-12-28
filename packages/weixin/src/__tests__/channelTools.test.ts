import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createChannelToolHandler } from '../channelTools.js'
import { createWeixinMcpServer, TypingStatus } from '../index.js'

type ChannelDeps = Parameters<typeof createChannelToolHandler>[0]

function handler(overrides: Partial<ChannelDeps> = {}) {
  const unexpected = async (): Promise<never> => {
    throw new Error('Unexpected channel operation')
  }
  return createChannelToolHandler({
    loadAccount: () => ({
      baseUrl: 'https://example.test',
      token: 'fixture',
      savedAt: '2025-01-01T00:00:00Z',
    }),
    getContextToken: chatId => `context-${chatId}`,
    fileExists: () => true,
    sendText: unexpected,
    sendMediaFile: unexpected,
    sendTyping: unexpected,
    getConfig: unexpected,
    ...overrides,
  })
}

describe('Weixin channel tools', () => {
  test('registers tools on the public MCP server and reports missing accounts', async () => {
    const previous = process.env.WEIXIN_STATE_DIR
    const dir = await mkdtemp(join(tmpdir(), 'weixin-channel-'))
    const client = new Client({ name: 'test-client', version: '1' })
    const server = createWeixinMcpServer('1')
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair()
    try {
      process.env.WEIXIN_STATE_DIR = dir
      await server.connect(serverTransport)
      await client.connect(clientTransport)
      const { tools } = await client.listTools()
      expect(tools.map(tool => tool.name)).toEqual(['reply', 'send_typing'])
      const result = await client.callTool({ name: 'reply', arguments: {} })
      expect(result.isError).toBe(true)
      expect(result.content).toEqual([
        {
          type: 'text',
          text: 'WeChat not connected. Run `ccb weixin login` first.',
        },
      ])
    } finally {
      if (previous === undefined) delete process.env.WEIXIN_STATE_DIR
      else process.env.WEIXIN_STATE_DIR = previous
      await Promise.all([client.close(), server.close()])
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('attaches the caption only to the first file and reuses the chat context', async () => {
    const sent: string[] = []
    const call = handler({
      async sendMediaFile({ to, text, contextToken, filePath }) {
        sent.push([to, contextToken, filePath, text].join('/'))
        return { messageId: 'test' }
      },
    })
    const result = await call({
      name: 'reply',
      arguments: { chat_id: 'one', text: 'caption', files: ['a', 42, 'b'] },
    })
    expect(result.isError).toBeUndefined()
    expect(sent).toEqual(['one/context-one/a/caption', 'one/context-one/b/'])
  })

  test('reports missing reply parameters and transport errors', async () => {
    const call = handler({
      async sendText() {
        throw new Error('offline')
      },
    })
    expect((await call({ name: 'reply' })).isError).toBe(true)
    const result = await call({
      name: 'reply',
      arguments: { chat_id: 'chat', text: 'hello' },
    })
    expect(result).toEqual({
      content: [{ type: 'text', text: 'Failed to send: Error: offline' }],
      isError: true,
    })
  })

  test('typing requires a ticket and uses the requested chat', async () => {
    const calls: unknown[] = []
    const call = handler({
      async getConfig(_url, _token, chatId) {
        return chatId === 'one' ? { typing_ticket: 'ticket' } : {}
      },
      async sendTyping(_url, _token, request) {
        calls.push(request)
        return {}
      },
    })
    for (const chat_id of ['one', 'two']) {
      const result = await call({ name: 'send_typing', arguments: { chat_id } })
      expect(result.isError).toBeUndefined()
    }
    expect(calls).toEqual([
      {
        ilink_user_id: 'one',
        typing_ticket: 'ticket',
        status: TypingStatus.TYPING,
      },
    ])
  })
})
