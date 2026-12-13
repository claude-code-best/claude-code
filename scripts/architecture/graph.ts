export type Graph = ReadonlyMap<string, ReadonlySet<string>>

/** Tarjan components, including one-node components only for self-imports. */
export function cycles(graph: Graph): string[][] {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const active = new Set<string>()
  const groups: string[][] = []
  function visit(path: string) {
    index.set(path, index.size)
    low.set(path, index.get(path)!)
    stack.push(path)
    active.add(path)
    for (const next of graph.get(path) ?? []) {
      if (!index.has(next)) {
        visit(next)
        low.set(path, Math.min(low.get(path)!, low.get(next)!))
      } else if (active.has(next)) {
        low.set(path, Math.min(low.get(path)!, index.get(next)!))
      }
    }
    if (low.get(path) !== index.get(path)) return
    const group: string[] = []
    for (;;) {
      const file = stack.pop()!
      active.delete(file)
      group.push(file)
      if (file === path) break
    }
    if (group.length > 1 || graph.get(path)?.has(path))
      groups.push(group.sort())
  }
  for (const file of graph.keys()) if (!index.has(file)) visit(file)
  return groups.sort(
    (a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!),
  )
}

export function guarded(path: string) {
  return /^(src\/(core|application|infrastructure|bootstrap)|packages\/agent-tools)\//.test(
    path,
  )
}

export function permitted(from: string, to: string): boolean {
  if (from.startsWith('src/core/')) return to.startsWith('src/core/')
  if (from.startsWith('src/application/'))
    return /^src\/(core|application)\//.test(to)
  if (from.startsWith('src/infrastructure/'))
    return (
      /^src\/(core|infrastructure)\//.test(to) ||
      to === 'src/utils/crypto.ts' ||
      to.startsWith('node:')
    )
  if (from.startsWith('packages/agent-tools/'))
    return to.startsWith('packages/agent-tools/')
  if (from.startsWith('src/bootstrap/'))
    return (
      !/^src\/(screens|components|commands|hooks|cli|services|tools)\//.test(
        to,
      ) &&
      !/^(@anthropic\/ink|react)(\/|$)/.test(to) &&
      !to.startsWith('packages/@ant/ink/')
    )
  return true
}

/** A component may split or shrink, but may not absorb new files or merge. */
export function cycleRegressions(
  current: readonly string[][],
  known: readonly string[][],
): string[] {
  const allowed = known.map(group => new Set(group))
  return current.flatMap(group => {
    if (allowed.some(existing => group.every(path => existing.has(path))))
      return []
    const added = group.filter(
      path => !allowed.some(existing => existing.has(path)),
    )
    return added.length > 0 ? added : group
  })
}
