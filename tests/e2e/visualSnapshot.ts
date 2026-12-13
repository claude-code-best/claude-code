import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

// biome-ignore lint/complexity/useRegexLiterals: Constructing the pattern avoids control-character lint noise.
const ANSI_ESCAPE_PATTERN = new RegExp(
  String.raw`\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))`,
  'g',
)
const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi
const ISO_DATE_PATTERN = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g
const PID_PATTERN = /\b(?:pid|ppid)=\d+\b/g
const ABSOLUTE_PATH_PATTERN = /(?:[A-Za-z]:[\\/]|\/)[^\n\r\t ]+/g

export type VisualSnapshotOptions = {
  name: string
  actual: string
  expected: string
  outputDirectory?: string
}

export function normalizeTerminalOutput(value: string): string {
  return value
    .replace(ANSI_ESCAPE_PATTERN, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(UUID_PATTERN, '<uuid>')
    .replace(ISO_DATE_PATTERN, '<timestamp>')
    .replace(PID_PATTERN, match => match.replace(/\d+$/, '<pid>'))
    .replace(ABSOLUTE_PATH_PATTERN, path => {
      if (path.startsWith('/tmp/') || path.startsWith('/private/tmp/')) {
        return '<temp-path>'
      }
      return path
    })
    .split('\n')
    .map(line => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trimEnd()
}

export function extractStableContract(output: string): string {
  const lines = normalizeTerminalOutput(output).split('\n')
  return lines
    .filter(line =>
      /^# Autonomy Deep Status$|^Autonomy (?:runs|flows):\s/.test(line),
    )
    .join('\n')
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function diffLines(expected: string, actual: string): string {
  const expectedLines = expected.split('\n')
  const actualLines = actual.split('\n')
  const max = Math.max(expectedLines.length, actualLines.length)
  const rows: string[] = []
  for (let index = 0; index < max; index += 1) {
    const left = expectedLines[index] ?? ''
    const right = actualLines[index] ?? ''
    const state = left === right ? 'same' : 'changed'
    rows.push(
      `<tr class="${state}"><td>${index + 1}</td><td>${escapeHtml(left)}</td><td>${escapeHtml(right)}</td></tr>`,
    )
  }
  return rows.join('\n')
}

export async function writeVisualReport(
  options: VisualSnapshotOptions,
): Promise<string> {
  const outputDirectory = resolve(options.outputDirectory ?? 'artifacts/e2e')
  const reportPath = resolve(outputDirectory, `${options.name}.html`)
  await mkdir(dirname(reportPath), { recursive: true })
  const expected = normalizeTerminalOutput(options.expected)
  const actual = normalizeTerminalOutput(options.actual)
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CLI visual comparison · ${escapeHtml(options.name)}</title>
<style>
:root{color-scheme:light dark;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#171513;color:#f4eee9}
body{margin:2rem;background:#211d1a}h1{font:600 1.2rem system-ui,sans-serif}p{color:#c5b8ae}
table{border-collapse:collapse;width:100%;font-size:.85rem}th,td{border:1px solid #4e443d;padding:.45rem;text-align:left;vertical-align:top;white-space:pre-wrap}th{background:#302823}td:first-child{width:4rem;text-align:right;color:#a89589}.changed td{background:#512c28}.same td{background:#24201d}
</style></head>
<body><h1>CLI visual comparison · ${escapeHtml(options.name)}</h1>
<p>Normalized terminal output. Green rows match. Red rows differ.</p>
<table><thead><tr><th>Line</th><th>Expected</th><th>Actual</th></tr></thead><tbody>${diffLines(expected, actual)}</tbody></table>
</body></html>`
  await writeFile(reportPath, html, 'utf8')
  return reportPath
}

export async function assertVisualSnapshot(
  options: VisualSnapshotOptions,
): Promise<string> {
  const expected = normalizeTerminalOutput(options.expected)
  const actual = normalizeTerminalOutput(options.actual)
  const reportPath = await writeVisualReport({ ...options, expected, actual })
  if (process.env.UPDATE_E2E_SNAPSHOTS === '1') {
    await writeFile(
      resolve(
        options.outputDirectory ?? 'artifacts/e2e',
        `${options.name}.actual.txt`,
      ),
      `${actual}\n`,
      'utf8',
    )
  }
  if (expected !== actual) {
    throw new Error(
      `Visual snapshot mismatch for ${options.name}. Report: ${reportPath}`,
    )
  }
  return reportPath
}

export async function readFixture(path: string): Promise<string> {
  return readFile(path, 'utf8')
}
