import { join } from 'node:path'
import { fixtures, reports } from './harness.js'
import { render, steps } from './onboarding.js'

type Comparison = {
  name: string
  title: string
  before: string[]
  after: string[]
  light?: boolean
}

export async function compareText(
  name: string,
  output: string,
): Promise<Comparison> {
  const reference = await Bun.file(join(fixtures, name + '.txt')).text()
  const asLines = (text: string) =>
    text
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .split('\n')
      .map(line => Bun.escapeHTML(line))
  return {
    name,
    title: name,
    before: asLines(reference),
    after: asLines(output),
  }
}

export async function compareFrames(frames: string[]) {
  const reference: unknown = await Bun.file(
    join(fixtures, 'onboarding.json'),
  ).json()
  if (
    !Array.isArray(reference) ||
    reference.length !== steps.length ||
    frames.length !== steps.length
  )
    throw new Error('Incorrect frame count')
  const result: Comparison[] = []
  for (const [index, step] of steps.entries()) {
    const saved: unknown = reference[index]
    const captured = frames[index]
    if (typeof saved !== 'string' || captured === undefined)
      throw new Error('Missing frame ' + index)
    const before = await render(saved)
    const after = await render(captured)
    if (!before.text.includes(step.marker))
      throw new Error('Reference state missing ' + step.marker)
    result.push({
      name: 'frame-' + index,
      title: step.label,
      light: index !== 0,
      before: before.rows,
      after: after.rows,
    })
  }
  return result
}

export async function report(name: string, comparisons: Comparison[]) {
  let total = 0
  const sections = comparisons.map(({ name, title, before, after, light }) => {
    const different = new Set<number>()
    const length = Math.max(before.length, after.length)
    for (let i = 0; i < length; i++) {
      if (before[i] !== after[i]) different.add(i)
    }
    total += different.size
    const pane = (label: string, lines: string[]) => {
      const display = lines
        .map((row, i) => (different.has(i) ? '<mark>' + row + '</mark>' : row))
        .join('\n')
      return (
        '<figure><figcaption>' +
        label +
        '</figcaption><pre class="' +
        (light ? 'light' : 'dark') +
        '">' +
        display +
        '</pre></figure>'
      )
    }
    return (
      '<section id="' +
      name +
      '"><h2>' +
      Bun.escapeHTML(title) +
      ' <small>' +
      different.size +
      ' 行差异</small></h2><div>' +
      pane('基线 · efa7c233', before) +
      pane('当前构建', after) +
      '</div></section>'
    )
  })
  const summary =
    name === 'onboarding'
      ? '100 × 40 · Xterm · 对比文字、位置、前景色、背景色与文字样式'
      : '非交互输出 · 统一换行符并忽略行末空格'
  const html =
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Claude Code · 终端回归对比</title>' +
    '<style>body{margin:0 auto;padding:28px;background:#f6f5f2;color:#262321;font:15px system-ui,sans-serif;max-width:1860px}h1{margin:0;font-size:28px}h2{margin:0;font-size:18px}small{margin-left:14px;color:#695f50;font-size:13px}section{margin-top:24px;padding:20px;background:#fff;border:1px solid #dad5cb;border-radius:12px}div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}figure{margin:0}figcaption{padding:12px 0;color:#655d54}pre{font:14px/18px "DejaVu Sans Mono",monospace;overflow:auto;padding:14px;margin:0;letter-spacing:0;border:1px solid #ccc7bd;border-radius:6px;tab-size:4}.dark{background:#191816;color:#ece8de}.light{background:#fafafa;color:#222}mark{outline:1px solid #d0441a;background:#fee7d6;color:#542616}@media(max-width:1024px){div{grid-template-columns:100%}}</style>' +
    '<body><h1>Claude Code · 终端回归对比</h1><p>' +
    summary +
    ' · 合计 ' +
    total +
    ' 行差异</p>' +
    sections.join('') +
    '</body></html>'
  const path = join(reports, name + '.html')
  await Bun.write(path, html)
  if (total > 0) throw new Error(total + ' differing rows. See ' + path)
}
