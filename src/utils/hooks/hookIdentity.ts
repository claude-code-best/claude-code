import type { HookCommand } from '../settings/types.js'
import { DEFAULT_HOOK_SHELL } from '../shell/shellProvider.js'

/** A hook's identity is shared by session registration and settings lookup. */
function sameCondition(x: { if?: string }, y: { if?: string }): boolean {
  return (x.if ?? '') === (y.if ?? '')
}

/**
 * Check if two hooks are equal (comparing only command/prompt content, not timeout)
 */
export function isHookEqual(
  a: HookCommand | { type: 'function'; timeout?: number },
  b: HookCommand | { type: 'function'; timeout?: number },
): boolean {
  if (a.type !== b.type) return false

  // Use switch for exhaustive type checking
  // Note: We only compare command/prompt content, not timeout
  // `if` is part of identity: same command with different `if` conditions
  // are distinct hooks (e.g., setup.sh if=Bash(git *) vs if=Bash(npm *)).
  switch (a.type) {
    case 'command':
      // shell is part of identity: same command string with different
      // shells are distinct hooks. Default 'bash' so undefined === 'bash'.
      return (
        b.type === 'command' &&
        a.command === b.command &&
        (a.shell ?? DEFAULT_HOOK_SHELL) === (b.shell ?? DEFAULT_HOOK_SHELL) &&
        sameCondition(a, b)
      )
    case 'prompt':
      return b.type === 'prompt' && a.prompt === b.prompt && sameCondition(a, b)
    case 'agent':
      return b.type === 'agent' && a.prompt === b.prompt && sameCondition(a, b)
    case 'http':
      return b.type === 'http' && a.url === b.url && sameCondition(a, b)
    case 'function':
      // Function hooks can't be compared (no stable identifier)
      return false
  }
}
