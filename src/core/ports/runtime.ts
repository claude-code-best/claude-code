import type { Clock } from './clock.js'
import type { IdGenerator } from './idGenerator.js'
import type { Logger } from './logger.js'

/**
 * Process-level capabilities required by application services.
 *
 * A runtime is deliberately made up of ports instead of exposing Bun, Node,
 * or browser globals to the application layer.
 */
export interface RuntimePorts {
  clock: Clock
  ids: IdGenerator
  logger: Logger
}
