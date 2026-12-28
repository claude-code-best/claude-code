import { resolve, join } from 'node:path'
import { fixtures, isolatedProject, invoke } from './harness.js'
import { capture } from './onboarding.js'

export const commands = [
  { name: 'cli-version', args: ['--version'] },
  { name: 'cli-help', args: ['--help'] },
  { name: 'mcp-help', args: ['mcp', '--help'] },
  { name: 'auth-help', args: ['auth', '--help'] },
  { name: 'autonomy-status', args: ['autonomy', 'status', '--deep'] },
]

if (import.meta.main) {
  if (!process.argv[2])
    throw new Error(
      'Specify the reference dist/cli.js from a separate checkout',
    )
  const entry = resolve(process.argv[2])
  const frames = await capture(entry)
  await Bun.write(
    join(fixtures, 'onboarding.json'),
    JSON.stringify(frames, null, 2) + '\n',
  )
  for (const { name, args } of commands) {
    using project = isolatedProject()
    const result = await invoke(entry, project, args)
    if (result.exitCode !== 0 || !result.stdout)
      throw new Error(name + ': ' + result.stderr)
    await Bun.write(
      join(fixtures, name + '.txt'),
      result.stdout.replace(/[ \t]+$/gm, ''),
    )
  }
}
