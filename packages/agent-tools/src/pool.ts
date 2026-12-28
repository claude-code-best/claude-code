import { type ToolIdentity, toolMatchesName } from './registry.js'

/** Apply deny rules before checking the REPL wrapper or running enabled hooks. */
export function selectTools<T extends ToolIdentity & { isEnabled(): boolean }>(
  tools: readonly T[],
  policy: {
    reserved: ReadonlySet<string>
    denied: (tool: T) => boolean
    wrapper: string | null
    wrapped: ReadonlySet<string>
  },
): T[] {
  const allowed = tools.filter(
    tool => !policy.reserved.has(tool.name) && !policy.denied(tool),
  )
  const wrapper = policy.wrapper
  const wrapped =
    wrapper !== null && allowed.some(tool => toolMatchesName(tool, wrapper))
  return allowed.filter(
    tool => !(wrapped && policy.wrapped.has(tool.name)) && tool.isEnabled(),
  )
}

/** Sort partitions separately. Built-ins form the cacheable prefix and win collisions. */
export function mergeToolPool<T extends ToolIdentity>(
  builtins: readonly T[],
  remote: readonly T[],
): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name)
  const pool = new Map<string, T>()
  for (const group of [builtins, remote]) {
    for (const tool of [...group].sort(byName)) {
      if (!pool.has(tool.name)) pool.set(tool.name, tool)
    }
  }
  return [...pool.values()]
}
