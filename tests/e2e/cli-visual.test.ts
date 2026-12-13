import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  assertVisualSnapshot,
  extractStableContract,
  readFixture,
} from './visualSnapshot.js'

const projectRoot = resolve(import.meta.dir, '../..')
const cliEntrypoint = resolve(projectRoot, 'dist/cli.js')
const fixturesRoot = resolve(import.meta.dir, 'fixtures')
let tempDir = ''

async function ensureCliBundle(): Promise<void> {
  if (existsSync(cliEntrypoint)) return
  const processHandle = Bun.spawn({
    cmd: [process.execPath, 'run', 'build'],
    cwd: projectRoot,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stderr, exitCode] = await Promise.all([
    new Response(processHandle.stderr).text(),
    processHandle.exited,
  ])
  if (exitCode !== 0 || !existsSync(cliEntrypoint)) {
    throw new Error(`Unable to build CLI bundle (exit=${exitCode})\n${stderr}`)
  }
}

async function runCli(
  args: string[],
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const child = Bun.spawn({
    cmd: [process.execPath, cliEntrypoint, ...args],
    cwd: tempDir,
    env: {
      ...process.env,
      CLAUDE_CONFIG_DIR: join(tempDir, 'config'),
      CI: 'true',
      GITHUB_ACTIONS: 'true',
      NODE_ENV: 'test',
      NO_COLOR: '1',
      TZ: 'UTC',
    },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, exitCode }
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'claude-code-e2e-'))
  await ensureCliBundle()
})

afterAll(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true })
})

describe('CLI end-to-end visual contracts', () => {
  test('version fast path renders the stable terminal contract', async () => {
    const result = await runCli(['--version'])
    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    const packageJson = JSON.parse(
      await readFile(join(projectRoot, 'package.json'), 'utf8'),
    ) as { version: string }
    const expected = (
      await readFixture(join(fixturesRoot, 'cli-version.txt'))
    ).replace('{{VERSION}}', packageJson.version)
    await assertVisualSnapshot({
      name: 'cli-version',
      expected,
      actual: result.stdout,
    })
  }, 120_000)

  test('autonomy status is usable from a clean project and keeps its visual headings', async () => {
    const result = await runCli(['autonomy', 'status', '--deep'])
    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('# Autonomy Deep Status')
    expect(result.stdout).toContain('Autonomy runs: 0')
    expect(result.stdout).toContain('Autonomy flows: 0')
    const expected = await readFixture(
      join(fixturesRoot, 'autonomy-status.contract.txt'),
    )
    const actual = extractStableContract(result.stdout)
    await assertVisualSnapshot({
      name: 'autonomy-status-contract',
      expected,
      actual,
    })
  }, 120_000)
})
