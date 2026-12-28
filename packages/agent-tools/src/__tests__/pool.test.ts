import { describe, expect, test } from 'bun:test'
import { mergeToolPool, selectTools } from '../pool.js'

describe('tool visibility', () => {
  const tool = (name: string, aliases: string[] = []) => ({
    name,
    aliases,
    isEnabled: () => true,
  })
  const policy = {
    reserved: new Set(['internal']),
    denied: ({ name }: { name: string }) => name === 'denied',
    wrapper: 'shell',
    wrapped: new Set(['read']),
  }
  test('denying the wrapper leaves allowed primitives visible', () => {
    const read = tool('read')
    const blocked = {
      ...tool('denied', ['shell']),
      isEnabled: () => {
        throw new Error('called a denied tool')
      },
    }
    expect(selectTools([blocked, read, tool('internal')], policy)).toEqual([
      read,
    ])
  })
  test('aliases trigger primitive filtering before enabled callbacks', () => {
    const shell = tool('repl', ['shell'])
    const read = {
      ...tool('read'),
      isEnabled: () => {
        throw new Error('called a hidden tool')
      },
    }
    expect(selectTools([shell, read], policy)).toEqual([shell])
  })
  test('preserves the built-in prefix and does not mutate either input', () => {
    const a = tool('z')
    const b = tool('b')
    const c = tool('a')
    const builtins = Object.freeze([a, b])
    const remote = Object.freeze([tool('b', ['alias']), c, c])
    const result = mergeToolPool(builtins, remote)
    expect(result).toEqual([b, a, c])
    expect(result[0]).toBe(b)
    expect(builtins[0]).toBe(a)
  })
})
