import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import {
  getOriginalCwd,
  getSessionId,
  getSessionProjectDir,
  regenerateSessionId,
  switchSession,
} from '../../../bootstrap/state.js'
import { sanitizePath } from '../../sessionStoragePortable.js'
import {
  getClaudeTempDir,
  getClaudeTempDirName,
  getProjectTempDir,
} from '../../tempDirectories.js'
import {
  _clearOutputsForTest,
  _resetTaskOutputDirForTest,
  appendTaskOutput,
  flushTaskOutput,
  getTaskOutput,
  getTaskOutputDir,
  getTaskOutputPath,
  initTaskOutput,
} from '../diskOutput.js'

const previousTemp = process.env.CLAUDE_CODE_TMPDIR
const session = getSessionId()
const project = getSessionProjectDir()
let temp: string
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'task-output-'))
  process.env.CLAUDE_CODE_TMPDIR = temp
  getClaudeTempDir.cache.clear?.()
  _resetTaskOutputDirForTest()
})
afterEach(async () => {
  await _clearOutputsForTest()
  _resetTaskOutputDirForTest()
  getClaudeTempDir.cache.clear?.()
  if (getSessionId() !== session) switchSession(session, project)
  if (previousTemp === undefined)
    Reflect.deleteProperty(process.env, 'CLAUDE_CODE_TMPDIR')
  else process.env.CLAUDE_CODE_TMPDIR = previousTemp
  await rm(temp, { recursive: true, force: true })
})

describe('task output paths', () => {
  test('uses the canonical user and project path and keeps active output reachable after clearing a session', async () => {
    const user =
      process.platform === 'win32'
        ? 'claude'
        : `claude-${process.getuid?.() ?? 0}`
    expect(getClaudeTempDirName()).toBe(user)
    const projectDir = join(
      await realpath(temp),
      user,
      sanitizePath(getOriginalCwd()),
    )
    expect(getProjectTempDir()).toBe(projectDir + sep)
    const output = join(projectDir, session, 'tasks', 'example.output')
    expect(await initTaskOutput('example')).toBe(output)
    appendTaskOutput('example', 'before ')
    regenerateSessionId()
    expect(getTaskOutputPath('example')).toBe(output)
    appendTaskOutput('example', 'after')
    await flushTaskOutput('example')
    expect(await getTaskOutput('example')).toBe('before after')
    _resetTaskOutputDirForTest()
    expect(getTaskOutputDir()).toBe(join(projectDir, getSessionId(), 'tasks'))
  })

  test.skipIf(process.platform === 'win32')(
    'uses a resolved and memoized base for symlinked temp roots',
    async () => {
      const real = join(temp, 'resolved')
      const alias = join(temp, 'alias')
      await mkdir(real)
      await symlink(real, alias, 'dir')
      process.env.CLAUDE_CODE_TMPDIR = alias
      const expected = join(await realpath(real), getClaudeTempDirName()) + sep
      expect(getClaudeTempDir()).toBe(expected)
      process.env.CLAUDE_CODE_TMPDIR = temp
      expect(getClaudeTempDir()).toBe(expected)
    },
  )

  test('keeps the configured base when it has not been created yet', () => {
    const missing = join(temp, 'missing')
    process.env.CLAUDE_CODE_TMPDIR = missing
    expect(getClaudeTempDir()).toBe(join(missing, getClaudeTempDirName()) + sep)
  })
})
