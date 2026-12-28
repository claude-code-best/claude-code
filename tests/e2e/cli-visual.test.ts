import { beforeAll, describe, expect, test } from 'bun:test'
import { dirname, join } from 'node:path'
import { cli, ensureBundle, isolatedProject, invoke } from './harness.js'
import { capture } from './onboarding.js'
import { commands } from './record.js'
import { compareFrames, compareText, report } from './visualSnapshot.js'

beforeAll(ensureBundle, 120_000)

describe('Built CLI end-to-end', () => {
  for (const runtime of ['bun', 'node']) {
    test(runtime +
      ' wrapper matches complete version, help and clean autonomy output', async () => {
      const executable =
        runtime === 'node' ? Bun.which('node') : process.execPath
      if (!executable)
        throw new Error('Node.js is required for the dual-runtime smoke test')
      const wrapper = join(dirname(cli), 'cli-' + runtime + '.js')
      const comparisons = []
      for (const { name, args } of commands) {
        using project = isolatedProject()
        const result = await invoke(wrapper, project, args, {}, executable)
        expect(result.exitCode, result.stderr).toBe(0)
        expect(result.stderr).toBe('')
        comparisons.push(await compareText(name, result.stdout))
      }
      await report(
        runtime === 'node' ? 'commands-node' : 'commands',
        comparisons,
      )
    }, 140_000)
  }

  test('invalid flags use stderr and fail before prompting', async () => {
    using project = isolatedProject()
    const result = await invoke(cli, project, ['--wrong-switch'])
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain("error: unknown option '--wrong-switch'")
  }, 30_000)

  test.skipIf(process.platform === 'win32')(
    'renders and navigates four real onboarding screens in a PTY',
    async () => {
      const frames = await capture(cli)
      expect(frames.length).toBe(4)
      await report('onboarding', await compareFrames(frames))
    },
    70_000,
  )
})
