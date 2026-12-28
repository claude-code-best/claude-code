import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clearSkillIndexCache } from '../skillSearch/localSearch.js'
import type { ExistingSkill } from './artifactCatalog.js'
import type { Instinct } from './instinctParser.js'
import type { LearnedSkillDraft } from './types.js'

const MAX_EVIDENCE_LINES_PER_APPEND = 20
const MAX_SKILL_FILE_BYTES = 50_000

export async function appendInstinctEvidenceToSkill(
  target: ExistingSkill,
  instincts: Instinct[],
): Promise<string> {
  const existing = await readFile(target.path, 'utf8').catch(
    () => target.content,
  )

  // Skip if the file already exceeds the size cap
  if (Buffer.byteLength(existing, 'utf8') >= MAX_SKILL_FILE_BYTES) {
    return target.path
  }

  const allEvidence = instincts.flatMap(instinct =>
    instinct.evidence.map(evidence => `- ${evidence}`),
  )
  const evidenceLines = allEvidence.slice(0, MAX_EVIDENCE_LINES_PER_APPEND)
  if (evidenceLines.length < allEvidence.length) {
    evidenceLines.push(
      `- [... ${allEvidence.length - evidenceLines.length} more evidence entries omitted]`,
    )
  }

  const now = new Date().toISOString()
  const block = [
    '',
    `## Learned evidence (${now})`,
    '',
    ...evidenceLines,
    '',
  ].join('\n')
  const merged = existing.endsWith('\n')
    ? existing + block
    : `${existing}\n${block}`

  // Final guard: truncate if merged exceeds size cap
  const finalContent =
    Buffer.byteLength(merged, 'utf8') > MAX_SKILL_FILE_BYTES
      ? merged.slice(0, MAX_SKILL_FILE_BYTES)
      : merged

  await writeFile(target.path, finalContent, 'utf8')
  clearSkillIndexCache()
  return target.path
}

export async function writeLearnedSkill(
  draft: LearnedSkillDraft,
): Promise<string> {
  await mkdir(draft.outputPath, { recursive: true })
  const filePath = join(draft.outputPath, 'SKILL.md')
  await writeFile(filePath, draft.content, 'utf8')
  clearSkillIndexCache()
  try {
    const { clearCommandsCache } = await import('../../commands.js')
    clearCommandsCache()
  } catch {
    // Best effort: the next process will see the generated skill even if the
    // in-process command cache cannot be cleared due to import timing.
  }
  return filePath
}
