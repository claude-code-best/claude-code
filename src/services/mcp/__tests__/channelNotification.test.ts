import { describe, expect, test } from 'bun:test'

import {
  ChannelMessageNotificationSchema,
  ChannelPermissionNotificationSchema,
  ChannelPermissionRequestNotificationSchema,
  findChannelEntry,
  wrapChannelMessage,
} from '../channelProtocol.js'

describe('findChannelEntry', () => {
  test('finds server entry by exact name match', () => {
    const channels = [{ kind: 'server' as const, name: 'my-server' }]
    expect(findChannelEntry('my-server', channels)).toBeDefined()
    expect(findChannelEntry('my-server', channels)!.name).toBe('my-server')
  })

  test('finds plugin entry by matching second segment', () => {
    const channels = [
      { kind: 'plugin' as const, name: 'slack', marketplace: 'local' },
    ]
    expect(findChannelEntry('plugin:slack:tg', channels)).toBeDefined()
  })

  test('returns undefined for no match', () => {
    const channels = [{ kind: 'server' as const, name: 'other' }]
    expect(findChannelEntry('my-server', channels)).toBeUndefined()
  })

  test('handles empty channels array', () => {
    expect(findChannelEntry('my-server', [])).toBeUndefined()
  })

  test('handles server name without colon', () => {
    const channels = [{ kind: 'server' as const, name: 'simple' }]
    expect(findChannelEntry('simple', channels)).toBeDefined()
  })

  test("handles 'plugin:name' format correctly", () => {
    const channels = [
      { kind: 'plugin' as const, name: 'slack', marketplace: 'local' },
    ]
    expect(findChannelEntry('plugin:slack:tg', channels)).toBeDefined()
    expect(findChannelEntry('plugin:discord:tg', channels)).toBeUndefined()
  })

  test('prefers exact match (server kind) over partial match', () => {
    const channels = [
      { kind: 'server' as const, name: 'plugin:slack' },
      { kind: 'plugin' as const, name: 'slack', marketplace: 'local' },
    ]
    const result = findChannelEntry('plugin:slack', channels)
    expect(result).toBeDefined()
    expect(result!.kind).toBe('server')
  })

  test('plugin kind does not match bare name', () => {
    const channels = [
      { kind: 'plugin' as const, name: 'slack', marketplace: 'local' },
    ]
    expect(findChannelEntry('slack', channels)).toBeUndefined()
  })
})

describe('channel protocol', () => {
  test('keeps inbound chat separate from permission responses', () => {
    const chat = {
      method: 'notifications/claude/channel' as const,
      params: { content: 'allow', meta: { chat_id: '42' } },
    }
    expect(ChannelMessageNotificationSchema().parse(chat)).toEqual(chat)
    expect(ChannelPermissionNotificationSchema().safeParse(chat).success).toBe(
      false,
    )
    expect(
      ChannelPermissionNotificationSchema().safeParse({
        method: 'notifications/claude/channel/permission',
        params: { request_id: 'id', behavior: 'allow' },
      }).success,
    ).toBe(true)
    expect(
      ChannelPermissionNotificationSchema().safeParse({
        method: 'notifications/claude/channel/permission',
        params: { request_id: 'id', behavior: 'other' },
      }).success,
    ).toBe(false)
  })
  test('preserves optional channel routing on approval requests', () => {
    const request = {
      method: 'notifications/claude/channel/permission_request' as const,
      params: {
        request_id: 'id',
        tool_name: 'read',
        description: 'Read file',
        input_preview: 'README',
        channel_context: { chat_id: '42' },
      },
    }
    expect(ChannelPermissionRequestNotificationSchema().parse(request)).toEqual(
      request,
    )
  })
  test('formats metadata as escaped XML attributes', () => {
    expect(
      wrapChannelMessage('sales&ops', 'text', {
        thread: 'a"b',
        'invalid key': 'hidden',
      }),
    ).toBe(
      '<channel source="sales&amp;ops" thread="a&quot;b">\ntext\n</channel>',
    )
  })
})
