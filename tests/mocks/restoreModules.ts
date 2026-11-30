import { afterAll, mock } from 'bun:test'

/**
 * Bun keeps `mock.module()` overrides process-global for the whole test run
 * and `mock.restore()` does not remove module mocks. A partial mock of a
 * widely imported module therefore leaks into every test file that is loaded
 * afterwards, which makes results depend on file order (this is what broke CI
 * with envUtils / bootstrap-state / uuid / growthbook mocks).
 *
 * Take a snapshot of the real module *before* registering the mock, then
 * restore it at the end of the file:
 *
 *   import * as realEnvUtils from 'src/utils/envUtils.js'
 *   const restoreEnvUtils = snapshotModule(
 *     'src/utils/envUtils.js',
 *     realEnvUtils,
 *   )
 *   mock.module('src/utils/envUtils.js', () => ({ ... }))
 *   restoreModulesAfterFile(restoreEnvUtils)
 *
 * Re-registering the snapshot also heals modules that were already imported
 * while the mock was active (Bun patches the module record in place).
 */
export type ModuleRestore = () => void

export function snapshotModule(
  specifier: string,
  namespace: object,
): ModuleRestore {
  const snapshot = { ...namespace }
  return () => {
    mock.module(specifier, () => snapshot)
  }
}

export function restoreModulesAfterFile(...restores: ModuleRestore[]): void {
  afterAll(() => {
    for (const restore of restores) restore()
  })
}
