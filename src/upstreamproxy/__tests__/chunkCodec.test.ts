import { describe, expect, test } from 'bun:test'
import { encodeChunk, decodeChunk } from '../chunkCodec.js'

describe('relay message framing', () => {
  for (const length of [0, 1, 127, 128, 16383, 16384, 524288]) {
    test(`round-trips a ${length} byte payload`, () => {
      const payload = new Uint8Array(length).fill(0xab)
      const encoded = encodeChunk(payload)
      expect(encoded[0]).toBe(0x0a)
      expect(encoded.buffer).toBeInstanceOf(ArrayBuffer)
      expect(decodeChunk(encoded)).toEqual(payload)
    })
  }

  test('ignores malformed message tags and truncated payloads', () => {
    expect(decodeChunk(Uint8Array.of(0x08, 1, 1))).toBeNull()
    expect(decodeChunk(Uint8Array.of(0x0a, 2, 1))).toBeNull()
  })
})
