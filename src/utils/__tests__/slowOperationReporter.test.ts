import { describe, expect, test } from 'bun:test'
import { resolve, join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createSlowOperationReporter } from '../slowOperationReporter.js'

describe('slow operation reporting', () => {
  test('records samples independently of debug output', () => {
    const recorded: [string, number][] = []
    const reporter = createSlowOperationReporter((name, duration) => {
      recorded.push([name, duration])
    })
    reporter.reportSlowOperation(() => 'startup', 30.125)
    expect(recorded).toEqual([['startup', 30.125]])
  })

  test('prevents recursive logging and preserves original duration and order', () => {
    const calls: string[] = []
    const reporter = createSlowOperationReporter((name, duration) => {
      calls.push(`${name} ${duration}`)
    })
    reporter.attachDebugWriter(line => {
      calls.push(line)
      reporter.reportSlowOperation(() => {
        throw new Error('Nested metadata must stay lazy')
      }, 105)
    })
    reporter.reportSlowOperation(() => 'read', 123.456)
    expect(calls).toEqual([
      '[SLOW OPERATION DETECTED] read (123.5ms)',
      'read 123.456',
    ])
  })

  test('resumes reporting if the debug writer throws', () => {
    const calls: string[] = []
    const reporter = createSlowOperationReporter(name => {
      calls.push(name)
    })
    reporter.attachDebugWriter(() => {
      throw new Error('write failed')
    })
    expect(() => reporter.reportSlowOperation(() => 'first', 20)).toThrow(
      'write failed',
    )
    reporter.attachDebugWriter(() => {})
    reporter.reportSlowOperation(() => 'second', 30)
    expect(calls).toEqual(['second'])
  })

  test('debug and filesystem integration reports a slow operation once with synchronous writes', () => {
    const home = mkdtempSync(join(tmpdir(), 'slow-probe-'))
    try {
      const probe = Bun.spawnSync({
        cmd: [
          process.execPath,
          '--feature=SLOW_OPERATION_LOGGING',
          '-e',
          `
          import { enableDebugLogging } from './src/utils/debug.ts'
          import { getFsImplementation, setFsImplementation } from './src/utils/fsOperations.ts'
          import { getSlowOperations } from './src/bootstrap/state.ts'
          import { jsonStringify } from './src/utils/slowOperations.ts'
          const lines = []
          const fs = getFsImplementation()
          setFsImplementation({
            ...fs,
            mkdirSync() {},
            appendFileSync(_path, line) {
              lines.push(line)
              jsonStringify({nested: true})
            },
          })
          enableDebugLogging()
          jsonStringify({test: 'probe'})
          console.log(JSON.stringify({lines, operations: getSlowOperations()}))
        `,
        ],
        cwd: resolve(import.meta.dir, '../../..'),
        env: {
          ...process.env,
          CLAUDE_CONFIG_DIR: home,
          CLAUDE_CODE_DEBUG_LOGS_DIR: home,
          NODE_ENV: 'development',
          USER_TYPE: 'ant',
          CLAUDE_CODE_SLOW_OPERATION_THRESHOLD_MS: '0',
          CLAUDE_CODE_DEBUG_LOG_LEVEL: 'debug',
        },
      })
      expect(probe.exitCode).toBe(0)
      const result: { lines: string[]; operations: { operation: string }[] } =
        JSON.parse(probe.stdout.toString())
      expect(result.lines).toHaveLength(1)
      expect(result.lines[0]).toContain(
        '[SLOW OPERATION DETECTED] JSON.stringify',
      )
      expect(result.operations).toHaveLength(1)
      expect(result.operations[0]?.operation).toContain('JSON.stringify')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})
