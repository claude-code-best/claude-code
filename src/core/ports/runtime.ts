import type { Clock } from './clock.js'
import type { IdGenerator } from './idGenerator.js'
import type { Result } from '../result.js'

/** Process-dependent inputs for constructing an isolated CLI session. */
export interface RuntimePorts {
  readonly clock: Clock
  readonly ids: IdGenerator
  readonly currentDirectory: () => string
  readonly canonicalize: (path: string) => Result<string, unknown>
  readonly internal: () => boolean
}
