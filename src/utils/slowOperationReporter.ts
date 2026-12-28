import { addSlowOperation } from '../bootstrap/state.js'

type DebugWriter = (message: string) => void

/**
 * Diagnostics are always recorded, even in callers that run without debug
 * output. The debug logger connects its writer during initialization.
 */
export function createSlowOperationReporter(record: typeof addSlowOperation) {
  let write: DebugWriter | undefined
  let reporting = false

  function attachDebugWriter(writer: DebugWriter): void {
    write = writer
  }

  function reportSlowOperation(
    describe: () => string,
    durationMs: number,
  ): void {
    // A synchronous log write can itself be measured by the filesystem
    // adapter. Suppress nested reports until both destinations have returned.
    if (reporting) return
    reporting = true
    try {
      const description = describe()
      write?.(
        `[SLOW OPERATION DETECTED] ${description} (${durationMs.toFixed(1)}ms)`,
      )
      record(description, durationMs)
    } finally {
      reporting = false
    }
  }

  return { attachDebugWriter, reportSlowOperation }
}

export const { attachDebugWriter, reportSlowOperation } =
  createSlowOperationReporter(addSlowOperation)
