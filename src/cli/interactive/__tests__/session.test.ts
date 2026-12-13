import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { Root } from '@anthropic/ink'
import { withResolvers } from '../../../utils/withResolvers.js'

const calls: string[] = []
let trusted = false
let headless = false
const record = (name: string) => () => {
  calls.push(name)
}

mock.module('../../../bootstrap/state.js', () => ({
  getIsNonInteractiveSession: () => headless,
}))
mock.module('../../../context.js', () => ({
  getUserContext: record('user'),
  getSystemContext: record('system'),
}))
mock.module('../../../services/analytics/sink.js', () => ({
  initializeAnalyticsGates: record('analytics'),
}))
mock.module('../../../services/tips/tipRegistry.js', () => ({
  getRelevantTips: record('tips'),
}))
mock.module('../../../utils/auth.js', () => ({
  prefetchAwsCredentialsAndBedRockInfoIfSafe: (load: () => void) => {
    calls.push('aws')
    load()
  },
  prefetchGcpCredentialsIfSafe: record('gcp'),
}))
mock.module('../../../utils/config.js', () => ({
  checkHasTrustDialogAccepted() {
    calls.push('trust')
    return trusted
  },
}))
mock.module('../../../utils/cwd.js', () => ({ getCwd: () => '/fixture' }))
mock.module('../../../utils/diagLogs.js', () => ({
  logForDiagnosticsNoPII: () => {},
}))
mock.module('../../../utils/model/modelStrings.js', () => ({
  getModelStrings: record('modelIds'),
}))
mock.module('../../../utils/model/modelCapabilities.js', () => ({
  refreshModelCapabilities: record('models'),
}))
mock.module('../../../utils/ripgrep.js', () => ({
  countFilesRoundedRg: record('files'),
}))
mock.module('../../../utils/settings/changeDetector.js', () => ({
  settingsChangeDetector: { initialize: record('settings') },
}))
mock.module('../../../utils/skills/skillChangeDetector.js', () => ({
  skillChangeDetector: { initialize: record('skills') },
}))
mock.module('../../../utils/user.js', () => ({ initUser: record('init') }))
mock.module('../../../utils/gracefulShutdown.js', () => ({
  gracefulShutdown: (status: number) => calls.push('shutdown ' + status),
}))

const { renderAndRun } = await import('../session.js')
const { startDeferredPrefetches } = await import(
  '../../startup/deferredPrefetches.js'
)

const env = { ...process.env }
beforeEach(() => {
  calls.length = 0
  trusted = false
  headless = false
  process.env.CLAUDE_CODE_SIMPLE = '0'
  process.env.USER_TYPE = 'external'
  process.env.CLAUDE_CODE_EXIT_AFTER_FIRST_RENDER = '0'
  process.env.CLAUDE_CODE_USE_BEDROCK = '0'
  process.env.CLAUDE_CODE_USE_VERTEX = '0'
})
afterEach(() => {
  for (const key of [
    'USER_TYPE',
    'CLAUDE_CODE_SIMPLE',
    'CLAUDE_CODE_EXIT_AFTER_FIRST_RENDER',
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_SKIP_BEDROCK_AUTH',
    'CLAUDE_CODE_USE_VERTEX',
    'CLAUDE_CODE_SKIP_VERTEX_AUTH',
  ]) {
    const value = env[key]
    if (value === undefined) Reflect.deleteProperty(process.env, key)
    else process.env[key] = value
  }
})

describe('interactive session startup', () => {
  test('renders first, skips system context before trust, and awaits exit before shutdown', async () => {
    const exit = withResolvers<void>()
    const root: Root = {
      render: node => calls.push(String(node)),
      unmount: record('unmount'),
      waitUntilExit: () => exit.promise,
    }
    const pending = renderAndRun(root, 'first frame')
    expect(calls).toEqual([
      'first frame',
      'init',
      'user',
      'trust',
      'tips',
      'files',
      'analytics',
      'models',
      'settings',
      'skills',
    ])
    exit.resolve()
    await pending
    expect(calls.at(-1)).toBe('shutdown 0')
  })
  test('prefetches system context after trust and skips the trust lookup for print', () => {
    trusted = true
    startDeferredPrefetches()
    expect(calls.slice(2, 4)).toEqual(['trust', 'system'])
    calls.length = 0
    headless = true
    startDeferredPrefetches()
    expect(calls).not.toContain('trust')
    expect(calls).toContain('system')
  })
  test('bare mode and first-frame benchmarks skip all prefetches', () => {
    process.env.CLAUDE_CODE_SIMPLE = '1'
    startDeferredPrefetches()
    process.env.CLAUDE_CODE_SIMPLE = '0'
    process.env.CLAUDE_CODE_EXIT_AFTER_FIRST_RENDER = '1'
    startDeferredPrefetches()
    expect(calls).toEqual([])
  })
  test('respects each provider’s authentication opt-out independently', () => {
    process.env.CLAUDE_CODE_USE_BEDROCK = '1'
    process.env.CLAUDE_CODE_USE_VERTEX = '1'
    process.env.CLAUDE_CODE_SKIP_BEDROCK_AUTH = '1'
    process.env.CLAUDE_CODE_SKIP_VERTEX_AUTH = '0'
    startDeferredPrefetches()
    expect(calls).toContain('gcp')
    expect(calls).not.toContain('aws')
    expect(calls).not.toContain('modelIds')
    calls.length = 0
    process.env.CLAUDE_CODE_SKIP_BEDROCK_AUTH = '0'
    process.env.CLAUDE_CODE_SKIP_VERTEX_AUTH = '1'
    startDeferredPrefetches()
    expect(calls).toContain('aws')
    expect(calls).toContain('modelIds')
    expect(calls).not.toContain('gcp')
  })
})
