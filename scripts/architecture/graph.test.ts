import { expect, test } from 'bun:test'
import { cycles, permitted, cycleRegressions } from './graph.js'

test('finds only strongly connected paths and self imports', () => {
  const graph = new Map([
    ['root', new Set(['a', 'd'])],
    ['a', new Set(['b'])],
    ['b', new Set(['a', 'c'])],
    ['d', new Set(['d'])],
  ])
  expect(cycles(graph)).toEqual([['a', 'b'], ['d']])
})
test('reject reverse imports and direct platform calls from pure packages', () => {
  expect(permitted('src/core/query/x.ts', 'node:fs')).toBe(false)
  expect(permitted('src/core/query/x.ts', 'src/application/index.ts')).toBe(
    false,
  )
  expect(permitted('src/application/repl/a.ts', 'src/core/query/x.ts')).toBe(
    true,
  )
  expect(permitted('src/application/repl/a.ts', 'src/utils/config.ts')).toBe(
    false,
  )
  expect(permitted('src/infrastructure/index.ts', 'src/screens/REPL.tsx')).toBe(
    false,
  )
  expect(permitted('src/bootstrap/identity.ts', 'src/components/App.tsx')).toBe(
    false,
  )
  expect(permitted('packages/agent-tools/src/index.ts', 'src/Tool.ts')).toBe(
    false,
  )
})

test('an unrelated deletion cannot compensate for new cycle members', () => {
  const known = [
    ['a', 'b', 'c'],
    ['d', 'e'],
  ]
  expect(cycleRegressions([['a', 'b']], known)).toEqual([])
  expect(cycleRegressions([['a', 'c', 'x']], known)).toEqual(['x'])
  expect(cycleRegressions([['a', 'e']], known)).toEqual(['a', 'e'])
  expect(cycleRegressions([['root']], known)).toEqual(['root'])
})
