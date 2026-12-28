/**
 * Receiver for the UDS messaging protocol. The listener owns binding, file
 * permissions and capability publication. Each receiver owns its own client
 * set and bounded inbox, including their lifetimes across stop and restart.
 */
import { timingSafeEqual } from 'node:crypto'
import type { Socket } from 'node:net'
import { logForDebugging } from './debug.js'
import { errorMessage } from './errors.js'
import { logError } from './log.js'
import { attachNdjsonFramer } from './ndjsonFramer.js'
import { jsonParse, jsonStringify } from './slowOperations.js'

export type UdsMessageType =
  | 'text'
  | 'notification'
  | 'query'
  | 'response'
  | 'error'
  | 'ping'
  | 'pong'

export type UdsMessage = {
  /** Discriminator */
  type: UdsMessageType
  /** Payload text / JSON content */
  data?: string
  /** Sender socket path (so the receiver can reply) */
  from?: string
  /** ISO timestamp */
  ts?: string
  /** Optional metadata */
  meta?: Record<string, unknown>
}

export type UdsInboxEntry = {
  id: string
  message: UdsMessage
  receivedAt: number
  status: 'pending' | 'processed'
}

export const MAX_UDS_INBOX_ENTRIES = 1_000
export const MAX_UDS_FRAME_BYTES = 64 * 1024
export const MAX_UDS_INBOX_BYTES = 2 * 1024 * 1024
export const MAX_UDS_CLIENTS = 128
export const UDS_AUTH_TIMEOUT_MS = 2_000
export const UDS_IDLE_TIMEOUT_MS = 30_000

function getMessageAuthToken(message: UdsMessage): string | undefined {
  const token = message.meta?.authToken
  return typeof token === 'string' ? token : undefined
}

function isAuthorizedMessage(
  message: UdsMessage,
  authToken: string | null,
): boolean {
  const provided = getMessageAuthToken(message)
  if (!provided || !authToken) return false
  const providedBuffer = Buffer.from(provided, 'utf8')
  const expectedBuffer = Buffer.from(authToken, 'utf8')
  if (providedBuffer.length !== expectedBuffer.length) return false
  return timingSafeEqual(providedBuffer, expectedBuffer)
}

function writeSocketMessage(socket: Socket, message: UdsMessage): void {
  if (socket.destroyed) return
  socket.write(jsonStringify(message) + '\n')
}

function writeSocketMessageAndDestroy(
  socket: Socket,
  message: UdsMessage,
): void {
  if (socket.destroyed) return
  socket.write(jsonStringify(message) + '\n', () => {
    if (!socket.destroyed) socket.destroy()
  })
}

function writeSocketErrorAndDestroy(socket: Socket, data: string): void {
  writeSocketMessageAndDestroy(socket, {
    type: 'error',
    data,
    ts: new Date().toISOString(),
  })
}

function stripAuthToken(message: UdsMessage): UdsMessage {
  const { authToken: _authToken, ...metaWithoutAuth } = message.meta ?? {}
  return {
    ...message,
    meta: Object.keys(metaWithoutAuth).length > 0 ? metaWithoutAuth : undefined,
  }
}

export function createUdsReceiver({
  getAuthToken,
  getSocketPath,
}: {
  getAuthToken: () => string | null
  getSocketPath: () => string | null
}) {
  let onEnqueueCb: (() => void) | null = null
  const clients = new Set<Socket>()
  const inbox: UdsInboxEntry[] = []
  let nextId = 1
  let inboxBytes = 0
  /**
   * Register a callback invoked whenever a message is enqueued into the inbox.
   * Used by the print/SDK query loop to kick off processing.
   */
  function setOnEnqueue(cb: (() => void) | null): void {
    onEnqueueCb = cb
  }

  /**
   * Drain all pending inbox messages and release retained history.
   */
  function drainInbox(): UdsInboxEntry[] {
    const pending = inbox.splice(0, inbox.length)
    inboxBytes = 0
    for (const entry of pending) {
      entry.status = 'processed'
    }
    return pending
  }

  function getMessageBytes(message: UdsMessage): number {
    return Buffer.byteLength(jsonStringify(message), 'utf8')
  }

  function enqueueInboxEntry(entry: UdsInboxEntry): boolean {
    const entryBytes = getMessageBytes(entry.message)
    if (
      entryBytes > MAX_UDS_FRAME_BYTES ||
      inbox.length >= MAX_UDS_INBOX_ENTRIES ||
      inboxBytes + entryBytes > MAX_UDS_INBOX_BYTES
    ) {
      logError(
        new Error(
          `[udsMessaging] inbox full (${inbox.length}/${MAX_UDS_INBOX_ENTRIES}, ${inboxBytes}/${MAX_UDS_INBOX_BYTES} bytes); dropping message type=${entry.message.type}`,
        ),
      )
      return false
    }
    inbox.push(entry)
    inboxBytes += entryBytes
    return true
  }

  function accept(socket: Socket): void {
    if (clients.size >= MAX_UDS_CLIENTS) {
      logForDebugging(
        `[udsMessaging] rejected client: ${clients.size}/${MAX_UDS_CLIENTS} clients already connected`,
      )
      socket.destroy()
      return
    }
    clients.add(socket)
    logForDebugging(`[udsMessaging] client connected (total: ${clients.size})`)
    let authenticated = false
    let closing = false
    const closeWithError = (data: string): void => {
      if (closing || socket.destroyed) return
      closing = true
      socket.pause()
      writeSocketErrorAndDestroy(socket, data)
    }
    const authTimer = setTimeout(() => {
      if (authenticated || socket.destroyed) return
      logForDebugging('[udsMessaging] closing unauthenticated idle client')
      closeWithError('authentication timeout')
    }, UDS_AUTH_TIMEOUT_MS)
    authTimer.unref?.()
    socket.setTimeout(UDS_IDLE_TIMEOUT_MS, () => {
      logForDebugging('[udsMessaging] closing idle client')
      closeWithError('idle timeout')
    })

    attachNdjsonFramer<UdsMessage>(
      socket,
      msg => {
        if (!isAuthorizedMessage(msg, getAuthToken())) {
          logForDebugging(
            `[udsMessaging] rejected unauthenticated message type=${msg.type}`,
          )
          closeWithError('unauthorized')
          return
        }
        if (!authenticated) {
          authenticated = true
          clearTimeout(authTimer)
        }

        // Handle ping with automatic pong
        if (msg.type === 'ping') {
          writeSocketMessage(socket, {
            type: 'pong',
            from: getSocketPath() ?? undefined,
            ts: new Date().toISOString(),
          })
          return
        }

        // Enqueue into inbox
        const sanitizedMessage = stripAuthToken(msg)
        const entry: UdsInboxEntry = {
          id: `uds-${nextId++}`,
          message: sanitizedMessage,
          receivedAt: Date.now(),
          status: 'pending',
        }
        if (!enqueueInboxEntry(entry)) {
          closeWithError('inbox full')
          return
        }
        logForDebugging(
          `[udsMessaging] enqueued message type=${msg.type} from=${msg.from ?? 'unknown'}`,
        )
        writeSocketMessage(socket, {
          type: 'response',
          data: 'ok',
          ts: new Date().toISOString(),
          meta: { id: entry.id },
        })
        onEnqueueCb?.()
      },
      text => jsonParse(text) as UdsMessage,
      {
        maxFrameBytes: MAX_UDS_FRAME_BYTES,
        onFrameError: error => {
          logForDebugging(`[udsMessaging] ${error.message}`)
          closeWithError(error.message)
        },
        onInvalidFrame: error => {
          logForDebugging(
            `[udsMessaging] invalid client frame: ${errorMessage(error)}`,
          )
          closeWithError('invalid frame')
        },
        destroyOnFrameError: false,
      },
    )

    socket.on('close', () => {
      clearTimeout(authTimer)
      clients.delete(socket)
    })

    socket.on('error', err => {
      clearTimeout(authTimer)
      clients.delete(socket)
      logForDebugging(`[udsMessaging] client error: ${errorMessage(err)}`)
    })
  }

  function closeClients(): void {
    for (const socket of clients) socket.destroy()
    clients.clear()
  }

  function clearInbox(): void {
    inbox.length = 0
    inboxBytes = 0
    onEnqueueCb = null
  }

  return { accept, closeClients, clearInbox, drainInbox, setOnEnqueue }
}
