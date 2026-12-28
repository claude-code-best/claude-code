import { describe, expect, test } from 'bun:test'
import { encodeRemoteInput } from '../remoteInput.js'

describe('encodeRemoteInput', () => {
  test('leaves plain prompts as strings and retains pasted whitespace', () => {
    expect(encodeRemoteInput(' plain ', {})).toEqual({
      messageContent: 'plain',
      remoteContent: 'plain',
    })
    const result = encodeRemoteInput('', {
      1: { id: 1, type: 'text', content: '  x ' },
    })
    expect(result.remoteContent).toEqual([{ type: 'text', text: '  x ' }])
    expect(result.imagePasteIds).toBeUndefined()
  })
  test('uses identical block order and stable image IDs in the UI and remote transport', () => {
    const result = encodeRemoteInput(' show ', {
      7: { id: 7, type: 'image', content: 'a', mediaType: 'image/jpeg' },
      4: { id: 4, type: 'text', content: 'more' },
      2: { id: 2, type: 'image', content: 'b' },
    })
    expect(result.imagePasteIds).toEqual([2, 7])
    expect(result.messageContent).toEqual([
      { type: 'text', text: 'show' },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'b' },
      },
      { type: 'text', text: 'more' },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: 'a' },
      },
    ])
    expect(result.remoteContent).toEqual(result.messageContent)
    expect(result.remoteContent).not.toBe(result.messageContent)
  })
})
