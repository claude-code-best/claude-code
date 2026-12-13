import { logForDebugging } from './debug.js'
import { isFsInaccessible } from './errors.js'
import { detectEncodingForResolvedPath } from './fileRead.js'
import { getFsImplementation, safeResolvePath } from './fsOperations.js'
import { logError } from './log.js'

export function detectFileEncoding(filePath: string): BufferEncoding {
  try {
    const fs = getFsImplementation()
    const { resolvedPath } = safeResolvePath(fs, filePath)
    return detectEncodingForResolvedPath(resolvedPath)
  } catch (error) {
    if (isFsInaccessible(error)) {
      logForDebugging(
        `detectFileEncoding failed for expected reason: ${error.code}`,
        {
          level: 'debug',
        },
      )
    } else {
      logError(error)
    }
    return 'utf8'
  }
}
