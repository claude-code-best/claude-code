/**
 * Protocol integration tests over loopback only. This exercises the same
 * receiver as the UDS listener, independently of AF_UNIX support. Socket
 * paths, OS permissions and capability files stay covered by udsMessaging.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import {
  createConnection,
  createServer,
  type Server,
  type Socket,
} from 'node:net'
import {
  createUdsReceiver,
  MAX_UDS_CLIENTS,
  MAX_UDS_FRAME_BYTES,
  MAX_UDS_INBOX_BYTES,
  MAX_UDS_INBOX_ENTRIES,
  type UdsMessage,
} from '../udsReceiver.js'

const host = '127.0.0.1'
const path = 'test-receiver'
let token: string
let receiver: ReturnType<typeof createUdsReceiver>
let server: Server
let port: number
const clients = new Set<Socket>()

beforeEach(async () => {
  token = randomBytes(32).toString('hex')
  receiver = createUdsReceiver({
    getAuthToken: () => token,
    getSocketPath: () => path,
  })
  server = createServer(receiver.accept)
  server.listen(0, host)
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No TCP address')
  port = address.port
})

afterEach(async () => {
  for (const socket of clients) socket.destroy()
  clients.clear()
  receiver.closeClients()
  receiver.clearInbox()
  await new Promise<void>(resolve => server.close(() => resolve()))
})

function frame(message: UdsMessage): string {
  return (
    JSON.stringify({
      ...message,
      meta: { ...message.meta, authToken: token },
    }) + '\n'
  )
}

function connect(): Socket {
  const socket = createConnection({ host, port })
  clients.add(socket)
  socket.once('close', () => clients.delete(socket))
  return socket
}

// Decode complete lines on the test client independently of the production framer.
function exchange(
  data: string,
  expected = 1,
  socket = connect(),
): Promise<UdsMessage[]> {
  return new Promise((resolve, reject) => {
    let pending = ''
    const replies: UdsMessage[] = []
    const cleanup = () => {
      socket.off('data', onData)
      socket.off('close', onClose)
      socket.off('error', onError)
    }
    const onError = (err: Error) => {
      cleanup()
      reject(err)
    }
    const onClose = () =>
      onError(
        new Error(`Closed after ${replies.length} of ${expected} replies`),
      )
    const onData = (chunk: string) => {
      const parts = (pending + chunk).split('\n')
      pending = parts.pop() ?? ''
      try {
        for (const line of parts) replies.push(JSON.parse(line))
      } catch {
        onError(new Error('Malformed JSON reply'))
        return
      }
      if (replies.length >= expected) {
        cleanup()
        resolve(replies)
      }
    }
    socket.setEncoding('utf8')
    socket.on('data', onData)
    socket.once('error', onError)
    socket.once('close', onClose)
    socket.write(data)
  })
}

describe('UDS protocol over loopback TCP', () => {
  test('handles batched frames, acknowledges in order and strips only the capability', async () => {
    let count = 0
    receiver.setOnEnqueue(() => {
      count++
    })
    const replies = await exchange(
      frame({ type: 'ping' }) +
        frame({ type: 'text', data: '世界', meta: { label: 'kept' } }) +
        frame({ type: 'notification', data: 'two' }),
      3,
    )
    expect(replies[0]).toMatchObject({ type: 'pong', from: path })
    expect(count).toBe(2)
    const entries = receiver.drainInbox()
    expect(entries.map(e => e.message)).toEqual([
      { type: 'text', data: '世界', meta: { label: 'kept' } },
      { type: 'notification', data: 'two', meta: undefined },
    ])
    expect(entries.every(entry => entry.status === 'processed')).toBe(true)
    expect(replies.slice(1).map(reply => reply.meta?.id)).toEqual(
      entries.map(e => e.id),
    )
    expect(receiver.drainInbox()).toEqual([])
  })

  test('checks each frame, including frames after a valid ping', async () => {
    const socket = connect()
    expect((await exchange(frame({ type: 'ping' }), 1, socket))[0]?.type).toBe(
      'pong',
    )
    const [missing] = await exchange('{"type":"text"}\n', 1, socket)
    expect(missing).toMatchObject({ type: 'error', data: 'unauthorized' })
    const [incorrect] = await exchange(
      JSON.stringify({
        type: 'text',
        meta: { authToken: 'z'.repeat(token.length) },
      }) + '\n',
    )
    expect(incorrect).toMatchObject({ type: 'error', data: 'unauthorized' })
    expect(receiver.drainInbox()).toEqual([])
  })

  test('expires idle clients before receiving any authenticated frame', async () => {
    const [reply] = await exchange('')
    expect(reply).toMatchObject({
      type: 'error',
      data: 'authentication timeout',
    })
    expect(receiver.drainInbox()).toEqual([])
  })

  test('rejects malformed JSON and overlong unterminated frames', async () => {
    const [invalid] = await exchange('{bad json}\n')
    expect(invalid).toMatchObject({ type: 'error', data: 'invalid frame' })
    const [oversized] = await exchange('x'.repeat(MAX_UDS_FRAME_BYTES + 1))
    expect(oversized?.type).toBe('error')
    expect(oversized?.data).toContain(`exceeded ${MAX_UDS_FRAME_BYTES} bytes`)
    expect(receiver.drainInbox()).toEqual([])
  })

  test('rejects entry overflow without evicting earlier messages and resets on drain', async () => {
    const n = MAX_UDS_INBOX_ENTRIES
    const batch = Array.from({ length: n + 1 }, (_, i) =>
      frame({ type: 'text', data: String(i) }),
    )
    const replies = await exchange(batch.join(''), n + 1)
    expect(replies.at(-1)).toMatchObject({ type: 'error', data: 'inbox full' })
    const entries = receiver.drainInbox()
    expect(entries).toHaveLength(n)
    expect(entries[0]?.message.data).toBe('0')
    expect(entries.at(-1)?.message.data).toBe(String(n - 1))
    expect(
      (await exchange(frame({ type: 'text', data: 'resumed' })))[0]?.type,
    ).toBe('response')
    expect(receiver.drainInbox()[0]?.message.data).toBe('resumed')
  })

  test('enforces the retained byte budget independently of entry count', async () => {
    const message: UdsMessage = { type: 'text', data: 'x'.repeat(32 * 1024) }
    const capacity = Math.floor(
      MAX_UDS_INBOX_BYTES / Buffer.byteLength(JSON.stringify(message)),
    )
    expect(capacity).toBeLessThan(MAX_UDS_INBOX_ENTRIES)
    const replies = await exchange(
      frame(message).repeat(capacity + 1),
      capacity + 1,
    )
    expect(replies.at(-1)).toMatchObject({ type: 'error', data: 'inbox full' })
    expect(receiver.drainInbox()).toHaveLength(capacity)
    expect((await exchange(frame(message)))[0]?.type).toBe('response')
  })

  test('closes the excess connection without disrupting existing clients', async () => {
    const ping = frame({ type: 'ping' })
    const sockets = Array.from({ length: MAX_UDS_CLIENTS }, connect)
    const results = await Promise.all(
      sockets.map(socket => exchange(ping, 1, socket)),
    )
    expect(results.every(([reply]) => reply?.type === 'pong')).toBe(true)
    const excess = connect()
    await once(excess, 'close')
    expect((await exchange(ping, 1, sockets[0]))[0]?.type).toBe('pong')
  })
})
