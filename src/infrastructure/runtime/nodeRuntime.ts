import { realpathSync } from 'node:fs'
import { cwd } from 'node:process'
import { randomUUID } from 'src/utils/crypto.js'
import { failure, success, type RuntimePorts } from 'src/core/index.js'

/** Only the composition root imports this adapter. Preserve the browser UUID shim. */
export const nodeRuntime: RuntimePorts = {
  clock: { nowMilliseconds: () => Date.now() },
  ids: { next: () => randomUUID() },
  currentDirectory: () =>
    typeof process !== 'undefined' &&
    typeof process.cwd === 'function' &&
    typeof realpathSync === 'function'
      ? cwd()
      : '',
  canonicalize(path) {
    try {
      return success(realpathSync(path))
    } catch (error) {
      return failure(error)
    }
  },
  internal: () => process.env.USER_TYPE === 'ant',
}
