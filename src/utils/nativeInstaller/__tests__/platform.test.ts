import { describe, expect, test } from 'bun:test'
import { getBinaryName, resolveNativePlatform } from '../platform.js'

describe('native binary selection', () => {
  for (const arch of ['x64', 'arm64'] as const) {
    test(`Linux ${arch} selects a libc-specific artifact`, () => {
      expect(resolveNativePlatform('linux', arch, () => false)).toBe(
        `linux-${arch}`,
      )
      expect(resolveNativePlatform('linux', arch, () => true)).toBe(
        `linux-${arch}-musl`,
      )
      expect(getBinaryName(`linux-${arch}-musl`)).toBe('claude')
    })

    test(`macOS and Windows ${arch} never probe Linux libc`, () => {
      const unexpectedProbe = () => {
        throw new Error('Unexpected libc probe')
      }
      const mac = resolveNativePlatform('darwin', arch, unexpectedProbe)
      const windows = resolveNativePlatform('win32', arch, unexpectedProbe)
      expect(mac).toBe(`darwin-${arch}`)
      expect(windows).toBe(`win32-${arch}`)
      expect(getBinaryName(mac)).toBe('claude')
      expect(getBinaryName(windows)).toBe('claude.exe')
    })
  }

  test('unsupported architectures fail before resolving the download path', () => {
    expect(() => resolveNativePlatform('linux', 'ia32', () => false)).toThrow(
      'Unsupported architecture: ia32',
    )
  })
})
