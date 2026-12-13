// Executed by tests/e2e/managedSettings.test.ts in a disposable PTY.
// Keep source-mode imports after MACRO setup, as in the production CLI.
import { installMacroFallback } from '../../../entrypoints/runtime.js'

installMacroFallback()
const { enableConfigs } = await import('../../../utils/config.js')
enableConfigs()
const { setIsInteractive } = await import('../../../bootstrap/state.js')
setIsInteractive(true)

const { createRoot, instances, Text } = await import('@anthropic/ink')
const { createElement } = await import('react')
const { checkManagedSettingsSecurity } = await import('../securityCheck.jsx')

const root = await createRoot()
const original = instances.get(process.stdout)
root.render(createElement(Text, {}, 'Existing session'))
const decision = await checkManagedSettingsSecurity(null, {
  env: { CUSTOM_MANAGED_SETTING: 'private-value' },
})
if (instances.get(process.stdout) !== original) {
  throw new Error('Approval dialog did not restore the existing session')
}
root.render(createElement(Text, {}, 'Session resumed with ' + decision))
await root.waitUntilExit()
