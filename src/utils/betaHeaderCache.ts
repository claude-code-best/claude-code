import memoize from 'lodash-es/memoize.js'

/** Model policy defines a fixed set of memoized header resolvers at startup.
 * OAuth writes invalidate all of them without importing model policy. */
export function createBetaHeaderCache() {
  const invalidators: (() => void)[] = []
  function memoizeBetas(resolve: (model: string) => string[]) {
    const cached = memoize(resolve)
    invalidators.push(() => cached.cache.clear?.())
    return cached
  }
  function clearBetasCaches(): void {
    for (const invalidate of invalidators) invalidate()
  }
  return { memoizeBetas, clearBetasCaches }
}

export const { memoizeBetas, clearBetasCaches } = createBetaHeaderCache()
