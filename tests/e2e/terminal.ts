import { Terminal, type IBufferCell } from '@xterm/headless'
import type { isolatedProject } from './harness.js'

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

type Frame = (
  key: string,
  marker: RegExp | string,
) => Promise<{ ansi: string; text: string }>

export async function withTerminal<Result>(
  project: ReturnType<typeof isolatedProject>,
  entry: string,
  run: (frame: Frame) => Promise<Result>,
  args: string[] = [],
  env: Record<string, string> = {},
): Promise<Result> {
  let raw = ''
  const decoder = new TextDecoder()
  await using pty = new Bun.Terminal({
    ...geometry,
    data(_, bytes) {
      raw += decoder.decode(bytes, { stream: true })
    },
  })
  const child = Bun.spawn([process.execPath, entry, ...args], {
    cwd: project.cwd,
    env: { ...project.env, ...env, TERM: 'xterm-256color' },
    terminal: pty,
  })

  try {
    return await run(async (key, marker) => {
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
        // Full-screen REPL uses the alternate buffer. Onboarding renders
        // synchronized updates instead. Drop startup diagnostics in both modes.
        const alternate = raw.indexOf('\x1b[?1049h')
        const start = alternate >= 0 ? alternate : raw.indexOf('\x1b[?2026h')
        const end = alternate >= 0 ? raw.length : raw.lastIndexOf('\x1b[?2026l')
        if (start < 0 || end < start) continue
        const ansi = raw.slice(start, end)
        const screen = await render(ansi)
        if (
          typeof marker === 'string'
            ? !screen.text.includes(marker)
            : !marker.test(screen.text)
        )
          continue

        return { ansi, text: screen.text }
      }
    })
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL')
    await child.exited
  }
}
