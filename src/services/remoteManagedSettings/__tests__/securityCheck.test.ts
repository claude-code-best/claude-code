import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { Root } from '@anthropic/ink'
import { isValidElement, type ReactNode } from 'react'
import { getIsInteractive, setIsInteractive } from '../../../bootstrap/state.js'
import type { SettingsJson } from '../../../utils/settings/types.js'
import { withResolvers } from '../../../utils/withResolvers.js'
import {
  checkManagedSettingsSecurity,
  handleSecurityCheckResult,
  withManagedSettingsTerminal,
} from '../securityCheck.jsx'

type DialogProps = {
  settings: SettingsJson
  onAccept: () => void
  onReject: () => void
}
function ManagedSettingsSecurityDialog(_props: DialogProps) {
  return null
}

function getDialog(node: ReactNode): DialogProps {
  if (
    isValidElement<DialogProps>(node) &&
    node.type === ManagedSettingsSecurityDialog
  ) {
    return node.props
  }
  if (!isValidElement<{ children: ReactNode }>(node)) {
    throw new Error('Approval dialog not mounted')
  }
  return getDialog(node.props.children)
}

const instances = new Map<NodeJS.WriteStream, object>()
const exitCodes: number[] = []
const trace: string[] = []
let onDialog: (props: DialogProps) => void
let close = withResolvers<void>()
let failMount = false
let isInteractive = false
const settings = { env: { CUSTOM_MANAGED_SETTING: 'a' } }

mock.module('../../../utils/gracefulShutdown.js', () => ({
  gracefulShutdownSync: (code: number) => exitCodes.push(code),
}))
mock.module(
  '../../../components/ManagedSettingsSecurityDialog/ManagedSettingsSecurityDialog.js',
  () => ({
    ManagedSettingsSecurityDialog,
  }),
)
mock.module('../../../keybindings/KeybindingProviderSetup.js', () => ({
  KeybindingSetup: () => null,
}))
mock.module('../../../state/AppState.js', () => ({
  AppStateProvider: () => null,
}))
mock.module('../../../utils/renderOptions.js', () => ({
  getBaseRenderOptions: () => ({}),
}))
mock.module('@anthropic/ink', () => ({
  instances,
  async createRoot(): Promise<Root> {
    trace.push('mount')
    if (failMount) throw new Error('Ink unavailable')
    instances.set(process.stdout, {})
    return {
      waitUntilExit: () => close.promise,
      render(node) {
        onDialog(getDialog(node))
      },
      unmount() {
        trace.push('unmount')
        instances.delete(process.stdout)
        close.resolve()
      },
    }
  },
}))

beforeEach(() => {
  isInteractive = getIsInteractive()
  setIsInteractive(true)
  exitCodes.length = 0
  trace.length = 0
  failMount = false
  close = withResolvers<void>()
  onDialog = () => {
    throw new Error('Unexpected dialog')
  }
})
afterEach(() => {
  instances.clear()
  setIsInteractive(isInteractive)
})

describe('managed settings security', () => {
  test('safe, removed and unchanged sensitive settings never mount Ink', async () => {
    for (const next of [
      null,
      {},
      { env: { ANTHROPIC_DEFAULT_SONNET_MODEL: 'model' } },
      { ...settings },
    ]) {
      const result = await checkManagedSettingsSecurity(settings, next)
      expect(result).toBe('no_check_needed')
      expect(handleSecurityCheckResult(result)).toBe(true)
    }
    expect(trace).toEqual([])
    expect(exitCodes).toEqual([])
  })

  test('non-interactive sessions keep the headless policy for new sensitive values', async () => {
    setIsInteractive(false)
    expect(await checkManagedSettingsSecurity(null, settings)).toBe(
      'no_check_needed',
    )
    expect(trace).toEqual([])
  })

  test('only an explicit approval permits a changed sensitive value', async () => {
    const next = { env: { CUSTOM_MANAGED_SETTING: 'b' } }
    onDialog = ({ settings, onAccept }) => {
      expect(settings).toBe(next)
      onAccept()
    }
    const result = await checkManagedSettingsSecurity(settings, next)
    expect(result).toBe('approved')
    expect(handleSecurityCheckResult(result)).toBe(true)
    expect(exitCodes).toEqual([])
    expect(trace).toEqual(['mount', 'unmount'])
  })

  test('rejection during the first frame wins over any later callbacks and stops the update', async () => {
    onDialog = ({ onReject, onAccept }) => {
      onReject()
      onAccept()
    }
    const result = await checkManagedSettingsSecurity(null, settings)
    expect(result).toBe('rejected')
    expect(handleSecurityCheckResult(result)).toBe(false)
    expect(exitCodes).toEqual([1])
    expect(trace).toEqual(['mount', 'unmount'])
  })

  for (const failure of ['mount', 'render', 'close', 'error']) {
    test(`dialog ${failure} failure settles and restores an existing REPL`, async () => {
      const previous = {
        enterAlternateScreen: () => trace.push('suspend'),
        exitAlternateScreen: () => trace.push('resume'),
      }
      instances.set(process.stdout, previous)
      failMount = failure === 'mount'
      onDialog = () => {
        if (failure === 'render') throw new Error('Render failed')
        if (failure === 'close') close.resolve()
        if (failure === 'error') close.reject(new Error('Ink exited'))
      }
      const result = await checkManagedSettingsSecurity(null, settings)
      expect(result).toBe('rejected')
      expect(instances.get(process.stdout)).toBe(previous)
      expect(trace).toEqual(
        failMount
          ? ['suspend', 'mount', 'resume']
          : ['suspend', 'mount', 'unmount', 'resume'],
      )
    }, 1500)
  }

  test('a visible dialog releases the terminal before main mounts the REPL', async () => {
    const opened = withResolvers<DialogProps>()
    onDialog = opened.resolve
    const result = checkManagedSettingsSecurity(null, settings)
    const mount = withManagedSettingsTerminal(async () => trace.push('main'))
    const dialog = await opened.promise
    expect(trace).toEqual(['mount'])
    dialog.onAccept()
    expect(await result).toBe('approved')
    await mount
    expect(trace).toEqual(['mount', 'unmount', 'main'])
  }, 1500)
})
