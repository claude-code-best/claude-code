import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { findCanonicalGitRoot, findGitRoot, getGitDir } from '../../git.js'
import { clearResolveGitDirCache, resolveGitDir } from '../gitFilesystem.js'
import { findGitRoot as lookup } from '../gitRoot.js'

let temp: string

function clearCaches(): void {
  findGitRoot.cache.clear()
  findCanonicalGitRoot.cache.clear()
  clearResolveGitDirCache()
}

beforeEach(async () => {
  clearCaches()
  temp = await realpath(await mkdtemp(join(tmpdir(), 'git-root-')))
})

afterEach(async () => {
  clearCaches()
  await rm(temp, { recursive: true, force: true })
})

describe('shared git root discovery', () => {
  test('command API and filesystem readers use the same cache', async () => {
    const nested = join(temp, 'nested')
    await mkdir(nested)
    await mkdir(join(temp, '.git'))
    expect(findGitRoot).toBe(lookup)
    expect(await resolveGitDir(nested)).toBe(join(temp, '.git'))
    expect(findGitRoot.cache.has(nested)).toBe(true)
    expect(findCanonicalGitRoot(nested)).toBe(temp)
    expect(await getGitDir(nested)).toBe(join(temp, '.git'))
  })

  test('canonicalizes only worktrees with matching gitdir back-links', async () => {
    const main = join(temp, 'main')
    const tree = join(temp, 'tree')
    const admin = join(main, '.git', 'worktrees', 'tree')
    const marker = join(tree, '.git')
    await mkdir(admin, { recursive: true })
    await mkdir(tree)
    await writeFile(marker, `gitdir: ${relative(tree, admin)}\n`)
    await writeFile(join(admin, 'commondir'), '../..\n')
    await writeFile(join(admin, 'gitdir'), `${marker}\n`)
    expect(findGitRoot(tree)).toBe(tree)
    expect(await getGitDir(tree)).toBe(admin)
    expect(findCanonicalGitRoot(tree)).toBe(main)
    await writeFile(join(admin, 'gitdir'), join(main, '.git'))
    findCanonicalGitRoot.cache.clear()
    expect(findCanonicalGitRoot(tree)).toBe(tree)
  })
})
