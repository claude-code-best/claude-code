import { isolatedProject } from './harness.js'
import { withTerminal } from './terminal.js'

export { render } from './terminal.js'

export const steps = [
  { label: '初次启动 · 深色主题', marker: 'Monokai Extended', key: '' },
  { label: '按 ↓ 预览浅色主题', marker: 'Syntax theme: GitHub', key: '\x1b[B' },
  {
    label: '回车确认 · 选择登录方式',
    marker: '❯ 1. Anthropic Compatible',
    key: '\r',
  },
  {
    label: '按 ↓ 选中 OpenAI Compatible',
    marker: '❯ 2. OpenAI Compatible',
    key: '\x1b[B',
  },
]

export async function capture(entry: string) {
  using project = isolatedProject()
  return await withTerminal(project, entry, async frame => {
    const frames: string[] = []
    for (const { marker, key } of steps) {
      frames.push((await frame(key, marker)).ansi)
    }
    return frames
  })
}
