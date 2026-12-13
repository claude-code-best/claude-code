import { afterEach, describe, expect, test } from 'bun:test'
import {
  configureInteractiveStreams,
  configureRuntimeEnvironment,
  installMacroFallback,
  type RuntimeMacro,
} from '../runtime.js'

type RuntimeWithMacro = typeof globalThis & { MACRO?: RuntimeMacro }

const runtime = globalThis as RuntimeWithMacro
const originalMacro = runtime.MACRO

function restoreMacro(): void {
  if (originalMacro === undefined) {
    Reflect.deleteProperty(runtime, 'MACRO')
  } else {
    runtime.MACRO = originalMacro
  }
}

afterEach(() => {
  restoreMacro()
})

describe('installMacroFallback', () => {
  test('installs deterministic development defaults when missing', () => {
    Reflect.deleteProperty(runtime, 'MACRO')
    installMacroFallback(
      { CLAUDE_CODE_VERSION: 'test-version' },
      () => '2026-01-01T00:00:00.000Z',
    )

    expect(runtime.MACRO).toEqual({
      VERSION: 'test-version',
      BUILD_TIME: '2026-01-01T00:00:00.000Z',
      FEEDBACK_CHANNEL: '',
      ISSUES_EXPLAINER: '',
      NATIVE_PACKAGE_URL: '',
      PACKAGE_URL: '',
      VERSION_CHANGELOG: '',
    })
  })

  test('does not overwrite build-injected values', () => {
    const injected: RuntimeMacro = {
      VERSION: 'injected',
      BUILD_TIME: 'build-time',
      FEEDBACK_CHANNEL: 'feedback',
      ISSUES_EXPLAINER: 'issues',
      NATIVE_PACKAGE_URL: 'native',
      PACKAGE_URL: 'package',
      VERSION_CHANGELOG: 'changelog',
    }
    runtime.MACRO = injected

    installMacroFallback({ CLAUDE_CODE_VERSION: 'ignored' }, () => 'ignored')

    expect(runtime.MACRO).toBe(injected)
  })
})

describe('configureRuntimeEnvironment', () => {
  test('disables corepack auto pinning and appends remote heap options', () => {
    const env = {
      CLAUDE_CODE_REMOTE: 'true',
      NODE_OPTIONS: '--trace-warnings',
    } as NodeJS.ProcessEnv

    configureRuntimeEnvironment(env)

    expect(env.COREPACK_ENABLE_AUTO_PIN).toBe('0')
    expect(env.NODE_OPTIONS).toBe('--trace-warnings --max-old-space-size=8192')
  })

  test('does not add remote options for local launches', () => {
    const env = { NODE_OPTIONS: '' } as NodeJS.ProcessEnv

    configureRuntimeEnvironment(env)

    expect(env.COREPACK_ENABLE_AUTO_PIN).toBe('0')
    expect(env.NODE_OPTIONS).toBe('')
  })
})

describe('configureInteractiveStreams', () => {
  test('marks non-tty streams as interactive when enabled', () => {
    const stream = {} as NodeJS.ReadStream

    configureInteractiveStreams(true, [stream])

    expect(stream.isTTY).toBe(true)
  })

  test('leaves streams unchanged when disabled', () => {
    const stream = {} as NodeJS.ReadStream

    configureInteractiveStreams(false, [stream])

    expect(stream.isTTY).toBeUndefined()
  })
})
