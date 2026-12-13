import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../..')
export const cli = join(root, 'dist', 'cli.js')
export const fixtures = join(import.meta.dir, 'fixtures')
export const reports = join(root, 'artifacts', 'e2e')

export async function ensureBundle() {
  if (existsSync(cli)) return
  const child = Bun.spawn([process.execPath, 'run', 'build'], {
    cwd: root,
    stdin: 'ignore',
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if ((await child.exited) !== 0 || !existsSync(cli))
    throw new Error('CLI bundle build failed')
}

// Do not inherit credentials, endpoint overrides, settings or feature flags.
export function isolatedProject() {
  const cwd = mkdtempSync(join(tmpdir(), 'ccb-e2e-'))
  return {
    cwd,
    env: {
      HOME: cwd,
      USERPROFILE: cwd,
      CLAUDE_CONFIG_DIR: join(cwd, 'config'),
      PATH: process.env.PATH,
      LANG: 'en_US.UTF-8',
      TZ: 'UTC',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    },
    [Symbol.dispose]() {
      rmSync(cwd, { recursive: true, force: true })
    },
  }
}

export async function invoke(
  entry: string,
  project: ReturnType<typeof isolatedProject>,
  args: string[],
  env: Record<string, string> = {},
) {
  const child = Bun.spawn([process.execPath, entry, ...args], {
    cwd: project.cwd,
    env: {
      ...project.env,
      CI: 'true',
      GITHUB_ACTIONS: 'true',
      NODE_ENV: 'test',
      NO_COLOR: '1',
      ...env,
    },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const timer = setTimeout(() => child.kill('SIGKILL'), 25_000)
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { stdout, stderr, exitCode }
  } finally {
    clearTimeout(timer)
  }
}
