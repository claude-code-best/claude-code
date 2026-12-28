import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { LearnedSkillDraft } from './types.js'

export type ExistingSkill = {
  name: string
  path: string
  description: string
  content: string
  confidence?: number
  status?: 'active' | 'superseded' | 'archived' | 'deleted'
  referencedBy?: string[]
  safeToDelete?: boolean
  quality?: 'low' | 'medium' | 'high'
}

export type LearnedArtifactKind = 'skill' | 'command' | 'agent'

export type ArtifactDraft = {
  name: string
  description: string
  content: string
}

function areRoots(items: string[] | ExistingSkill[]): items is string[] {
  return typeof items[0] === 'string'
}

export async function compareExistingArtifacts(
  kind: LearnedArtifactKind,
  draft: ArtifactDraft,
  rootsOrSkills: string[] | ExistingSkill[],
): Promise<ExistingSkill[]> {
  const existing = areRoots(rootsOrSkills)
    ? await loadExistingArtifacts(kind, rootsOrSkills)
    : rootsOrSkills
  const draftTerms = terms(draft)
  return existing
    .map(skill => ({
      skill,
      score: overlapScore(draftTerms, terms(skill)),
    }))
    .filter(item => item.score >= 0.18)
    .sort((a, b) => b.score - a.score)
    .map(item => item.skill)
}

export async function compareExistingSkills(
  draft: LearnedSkillDraft,
  rootsOrSkills: string[] | ExistingSkill[],
): Promise<ExistingSkill[]> {
  return compareExistingArtifacts('skill', draft, rootsOrSkills)
}

export async function loadExistingArtifacts(
  kind: LearnedArtifactKind,
  roots: string[],
): Promise<ExistingSkill[]> {
  const results: ExistingSkill[] = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    await collectArtifactFiles(kind, root, results)
  }
  return results
}

export async function loadExistingSkills(
  roots: string[],
): Promise<ExistingSkill[]> {
  return loadExistingArtifacts('skill', roots)
}

// Archived artifacts must stay out of both duplicate detection and replacement
// planning. Skills use one manifest per directory, commands and agents use
// individual Markdown files.
async function collectArtifactFiles(
  kind: LearnedArtifactKind,
  root: string,
  results: ExistingSkill[],
): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== '.archive') {
        await collectArtifactFiles(kind, full, results)
      }
      continue
    }
    if (!entry.isFile()) continue
    const isSkill = kind === 'skill'
    if (isSkill ? entry.name !== 'SKILL.md' : !entry.name.endsWith('.md'))
      continue

    const content = await readFile(full, 'utf8')
    const fallback = isSkill ? basename(root) : entry.name.slice(0, -3)
    results.push({
      name: parseFrontmatter(content, 'name') ?? fallback,
      description: parseFrontmatter(content, 'description') ?? '',
      path: full,
      content,
    })
  }
}

function parseFrontmatter(content: string, key: string): string | undefined {
  // Restrict the search to the actual YAML frontmatter block between the
  // opening `---` and the next `---`. A naked body line like
  // `origin: skill-learning` in a user-authored doc must NOT be mistaken
  // for a generated-skill marker.
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!fmMatch) return undefined
  const match = fmMatch[1].match(new RegExp(`^${key}:\\s*"?([^"\\n]+)"?`, 'm'))
  return match?.[1]?.trim()
}

export function isSkillLearningGenerated(skill: ExistingSkill): boolean {
  return parseFrontmatter(skill.content, 'origin') === 'skill-learning'
}

function terms(artifact: ArtifactDraft): Set<string> {
  const value = `${artifact.name} ${artifact.description} ${artifact.content}`
  return new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(term => term.length > 2),
  )
}

function overlapScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const term of a) {
    if (b.has(term)) intersection++
  }
  return intersection / Math.min(a.size, b.size)
}

export function scoreArtifactOverlap(
  draft: ArtifactDraft,
  existing: ArtifactDraft,
): number {
  return overlapScore(terms(draft), terms(existing))
}
