import type { Context } from 'hono'
import { log } from '../logger'
import { type SessionEvent, getEventBus } from './event-bus'
import { toWebFrame, toWorkerClientFrame } from './event-frames'

export interface SSEWriter {
  send(event: SessionEvent): void
  close(): void
}

type Frame = (event: SessionEvent) => string | undefined
const encoder = new TextEncoder()
const keepalive = encoder.encode(': keepalive\n\n')

/** The subscriber, timer and abort handler all belong to exactly one stream. */
function openWriter(signal: AbortSignal, frame: Frame, release: () => void) {
  let sink: ReadableStreamDefaultController<Uint8Array> | undefined
  function close() {
    if (!sink) return
    const controller = sink
    sink = undefined
    signal.removeEventListener('abort', close)
    release()
    controller.close()
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      sink = controller
      if (signal.aborted) close()
      else signal.addEventListener('abort', close, { once: true })
    },
    cancel() {
      if (!sink) return
      sink = undefined
      signal.removeEventListener('abort', close)
      release()
    },
  })
  function send(event: SessionEvent) {
    if (!sink) return
    const value = frame(event)
    if (value !== undefined) sink.enqueue(encoder.encode(value))
  }
  return { stream, close, send, ping: () => sink?.enqueue(keepalive.slice()) }
}

export function createSSEWriter(
  c: Context,
): SSEWriter & { readonly stream: ReadableStream<Uint8Array> } {
  return openWriter(c.req.raw.signal, toWebFrame, () => {})
}

function subscribe(
  c: Context,
  sessionId: string,
  cursor: number,
  frame: Frame,
) {
  const signal = c.req.raw.signal
  const bus = getEventBus(sessionId)
  let unsubscribe: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const writer = openWriter(signal, frame, () => {
    unsubscribe?.()
    if (timer !== undefined) clearInterval(timer)
  })
  if (!signal.aborted) {
    try {
      if (cursor > 0) {
        for (const event of bus.getEventsSince(cursor)) writer.send(event)
      }
      writer.ping()
      unsubscribe = bus.subscribe(event => {
        if (frame === toWebFrame) {
          log(
            `[RC-DEBUG] SSE -> web: sessionId=${sessionId} type=${event.type} dir=${event.direction} seq=${event.seqNum}`,
          )
        }
        writer.send(event)
      })
      timer = setInterval(writer.ping, 15_000)
    } catch (error) {
      writer.close()
      throw error
    }
  }
  return new Response(writer.stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}

export function createSSEStream(c: Context, sessionId: string, fromSeqNum = 0) {
  return subscribe(c, sessionId, fromSeqNum, toWebFrame)
}

export function createWorkerEventStream(
  c: Context,
  sessionId: string,
  fromSeqNum = 0,
) {
  return subscribe(c, sessionId, fromSeqNum, event =>
    event.direction === 'outbound' ? toWorkerClientFrame(event) : undefined,
  )
}
