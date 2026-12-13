import type { RuntimePorts } from 'src/core/ports/runtime.js'
import {
  NodeClock,
  NodeIdGenerator,
  NodeLogger,
} from 'src/infrastructure/runtime/nodeRuntime.js'

/** Creates the default runtime used by the CLI entrypoint. */
export function createRuntime(): RuntimePorts {
  return {
    clock: new NodeClock(),
    ids: new NodeIdGenerator(),
    logger: new NodeLogger(),
  }
}
