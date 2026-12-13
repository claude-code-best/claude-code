import { Terminal, type IBufferCell } from '@xterm/headless'
import { isolatedProject } from './harness.js'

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
const geometry = { cols: 100, rows: 40 }

function color(value: number, rgb: boolean) {
  if (rgb) return '#' + value.toString(16).padStart(6, '0')
  if (value < 16)
    return (
      '#' +
      [
        '000000',
        'cd0000',
        '00cd00',
        'cdcd00',
        '0000ee',
        'cd00cd',
        '00cdcd',
        'e5e5e5',
        '7f7f7f',
        'ff0000',
        '00ff00',
        'ffff00',
        '5c5cff',
        'ff00ff',
        '00ffff',
        'ffffff',
      ][value]
    )
  if (value >= 232)
    return (
      'rgb(' +
      Array(3)
        .fill(8 + (value - 232) * 10)
        .join(',') +
      ')'
    )
  const channels = [36, 6, 1].map(
    divisor =>
      [0, 95, 135, 175, 215, 255][Math.floor((value - 16) / divisor) % 6],
  )
  return 'rgb(' + channels.join(',') + ')'
}

function style(cell: IBufferCell) {
  return [
    !cell.isFgDefault() && 'color:' + color(cell.getFgColor(), cell.isFgRGB()),
    !cell.isBgDefault() &&
      'background:' + color(cell.getBgColor(), cell.isBgRGB()),
    cell.isBold() && 'font-weight:bold',
    cell.isDim() && 'opacity:.6',
    cell.isItalic() && 'font-style:italic',
    cell.isUnderline() && 'text-decoration:underline',
    cell.isInverse() && 'filter:invert(1)',
  ]
    .filter(Boolean)
    .join(';')
}

export async function render(ansi: string) {
  const terminal = new Terminal({ ...geometry, allowProposedApi: true })
  try {
    await new Promise<void>(done => terminal.write(ansi, done))
    const screen = terminal.buffer.active
    const rows: string[] = []
    const plain: string[] = []
    for (let y = 0; y < terminal.rows; y++) {
      const line = screen.getLine(screen.viewportY + y)
      if (!line) throw new Error('Terminal missing viewport row ' + y)
      plain.push(line.translateToString(true))
      let markup = ''
      let previous = ''
      for (let x = 0; x < terminal.cols; x++) {
        const cell = line.getCell(x)
        if (!cell || !cell.getWidth()) continue
        const current = style(cell)
        if (current !== previous) {
          if (previous) markup += '</span>'
          if (current) markup += '<span style="' + current + '">'
          previous = current
        }
        markup += Bun.escapeHTML(cell.getChars() || ' ')
      }
      if (previous) markup += '</span>'
      rows.push(markup)
    }
    return { rows, text: plain.join('\n') }
  } finally {
    terminal.dispose()
  }
}

export async function capture(entry: string) {
  using project = isolatedProject()
  let raw = ''
  const decoder = new TextDecoder()
  await using pty = new Bun.Terminal({
    ...geometry,
    data(_, bytes) {
      raw += decoder.decode(bytes, { stream: true })
    },
  })
  const child = Bun.spawn([process.execPath, entry], {
    cwd: project.cwd,
    env: { ...project.env, TERM: 'xterm-256color' },
    terminal: pty,
  })
  const frames: string[] = []
  try {
    for (const { marker, key } of steps) {
      const deadline = Date.now() + 15000
      let length = raw.length
      if (key) pty.write(key)
      for (;;) {
        if (Date.now() >= deadline || child.exitCode !== null) {
          throw new Error(
            'Did not reach ' + marker + '\n' + Bun.stripANSI(raw.slice(-900)),
          )
        }
        await Bun.sleep(40)
        if (length === raw.length) continue
        length = raw.length
        // Ignore diagnostics emitted before Ink opens its synchronized screen.
        const start = raw.indexOf('\x1b[?2026h')
        const end = raw.lastIndexOf('\x1b[?2026l')
        if (start < 0 || end < start) continue
        const ansi = raw.slice(start, end)
        const screen = await render(ansi)
        if (!screen.text.includes(marker)) continue
        frames.push(ansi)
        break
      }
    }
    return frames
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL')
    await child.exited
  }
}
