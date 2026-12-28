import type { ComputerUseAPI as SwiftAPI } from '@ant/computer-use-swift'

// Older native builds expose these optional capabilities alongside the
// portable API implemented by the TypeScript backends.
export interface ComputerUseAPI extends SwiftAPI {
  _drainMainRunLoop?(): void
  hotkey?: {
    registerEscape(onEscape: () => void): boolean
    unregister(): void
    notifyExpectedEscape(): void
  }
  tcc?: {
    checkAccessibility(): boolean
    checkScreenRecording(): boolean
  }
}

let cached: ComputerUseAPI | undefined

/**
 * macOS-only loader for @ant/computer-use-swift.
 * Non-darwin platforms should use src/utils/computerUse/platforms/ instead.
 */
export function requireComputerUseSwift(): ComputerUseAPI {
  if (cached) return cached
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod:
    | { ComputerUseAPI: new () => ComputerUseAPI }
    | ComputerUseAPI = require('@ant/computer-use-swift')
  cached = 'ComputerUseAPI' in mod ? new mod.ComputerUseAPI() : mod
  return cached
}
