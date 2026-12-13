import { randomUUID } from 'node:crypto'
import type { Clock } from 'src/core/ports/clock.js'
import type { IdGenerator } from 'src/core/ports/idGenerator.js'
import type { Logger } from 'src/core/ports/logger.js'

export class NodeClock implements Clock {
  now(): Date {
    return new Date()
  }

  nowMilliseconds(): number {
    return Date.now()
  }
}

export class NodeIdGenerator implements IdGenerator {
  next(): string {
    return randomUUID()
  }
}

export class NodeLogger implements Logger {
  debug(message: string, context?: Readonly<Record<string, unknown>>): void {
    console.debug(message, context)
  }

  info(message: string, context?: Readonly<Record<string, unknown>>): void {
    console.info(message, context)
  }

  warn(message: string, context?: Readonly<Record<string, unknown>>): void {
    console.warn(message, context)
  }

  error(
    message: string,
    error?: unknown,
    context?: Readonly<Record<string, unknown>>,
  ): void {
    console.error(message, error, context)
  }
}
