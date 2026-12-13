import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { isolatedProject } from './harness.js'
import { withTerminal } from './terminal.js'

const entry = resolve(
  import.meta.dir,
  '../../src/services/remoteManagedSettings/__tests__/interactiveFixture.ts',
)

for (const [key, decision] of [
  ['\r', 'approved'],
  ['\x1b', 'rejected'],
] as const) {
  test.skipIf(process.platform === 'win32')(
    'managed settings dialog restores the existing session after ' + decision,
    async () => {
      using project = isolatedProject()
      await withTerminal(project, entry, async frame => {
        const prompt = await frame('', 'Enter to confirm')
        expect(prompt.text).toContain('Managed settings require approval')
        expect(prompt.text).toContain('CUSTOM_MANAGED_SETTING')
        expect(prompt.text).not.toContain('private-value')
        await frame(key, 'Session resumed with ' + decision)
      })
    },
    35_000,
  )
}
