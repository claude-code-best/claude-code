import { describe, expect, test } from 'bun:test'
import { resolveNavigation } from '../lib/navigation'
const root = 'https://localhost/code/'
describe('resolveNavigation', () => {
  test('imports identity and binds a session exactly once', () => {
    const route = resolveNavigation(root + '?uuid=u&sid=s1', null)
    expect(route).toMatchObject({
      uuid: 'u',
      bind: 's1',
      replace: '/code/s1',
      page: { kind: 'session', id: 's1' },
    })
    expect(
      resolveNavigation(new URL(route.replace!, root).href, null).bind,
    ).toBeNull()
  })
  test('consumes direct credentials without placing them on the URL', () => {
    const route = resolveNavigation(
      root + '?uuid=u&acp=1&theme=dark',
      JSON.stringify({ url: 'ws://localhost', token: 'test-only' }),
    )
    expect(route).toMatchObject({
      uuid: 'u',
      consume: true,
      bind: null,
      replace: root + '?theme=dark',
      page: { kind: 'direct' },
    })
  })
  test('rejects non-string fields and recovers from malformed storage', () => {
    for (const raw of ['{', 'null', '{"url":1,"token":2}']) {
      expect(resolveNavigation(root + 's2?acp=1', raw)).toMatchObject({
        consume: true,
        page: { kind: 'session', id: 's2' },
      })
    }
  })
  test('leaves unrelated handoffs untouched', () => {
    expect(resolveNavigation(root, '{}')).toMatchObject({
      consume: false,
      page: { kind: 'dashboard' },
    })
  })
})
