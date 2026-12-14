import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  compareExistingArtifacts,
  isSkillLearningGenerated,
  loadExistingArtifacts,
  scoreArtifactOverlap,
  type ExistingSkill,
} from '../artifactCatalog.js'

function entry(name: string, content: string): ExistingSkill {
  return { name, description: '', content, path: name }
}

describe('learned artifact catalog', () => {
  test('skills select manifests while commands and agents accept all active Markdown files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'artifact-catalog-'))
    try {
      await mkdir(join(root, 'active', '.archive'), { recursive: true })
      await writeFile(join(root, 'active', 'SKILL.md'), 'named by directory')
      await writeFile(join(root, 'active', 'guide.md'), 'named by file')
      await writeFile(join(root, 'active', 'ignored.txt'), 'ignored')
      await writeFile(join(root, 'active', '.archive', 'SKILL.md'), 'inactive')

      const skills = await loadExistingArtifacts('skill', [root])
      expect(skills.map(skill => skill.name)).toEqual(['active'])
      for (const kind of ['command', 'agent'] as const) {
        const items = await loadExistingArtifacts(kind, [root])
        expect(items.map(item => item.name).sort()).toEqual(['SKILL', 'guide'])
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('orders candidates by overlap and treats an empty source as no matches', async () => {
    const draft = entry('testing', 'project patterns')
    const exact = entry('testing', 'patterns project')
    const partial = entry('unique', 'patterns')
    const other = entry('another', 'skill')
    const matches = await compareExistingArtifacts('skill', draft, [
      partial,
      other,
      exact,
    ])
    expect(matches).toEqual([exact, partial])
    expect(scoreArtifactOverlap(draft, partial)).toBe(0.5)
    expect(await compareExistingArtifacts('skill', draft, [])).toEqual([])
  })

  test('does not treat a marker in the body of a user skill as generated metadata', () => {
    const body = entry(
      'manual',
      '---\nname: Manual\n---\norigin: skill-learning',
    )
    const generated = entry(
      'generated',
      '---\norigin: skill-learning\n---\nHello',
    )
    expect(isSkillLearningGenerated(body)).toBe(false)
    expect(isSkillLearningGenerated(generated)).toBe(true)
  })
})
