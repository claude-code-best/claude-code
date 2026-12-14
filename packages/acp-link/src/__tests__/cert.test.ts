import { describe, test, expect } from 'bun:test'
import { getLanIPs } from '../cert.js'

describe('getLanIPs', () => {
  test('returns an array', () => {
    const ips = getLanIPs()
    expect(Array.isArray(ips)).toBe(true)
  })

  test('returns only IPv4 addresses', () => {
    const ips = getLanIPs()
    for (const ip of ips) {
      // IPv4 format: x.x.x.x
      expect(ip).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
    }
  })

  test('does not include loopback addresses', () => {
    const ips = getLanIPs()
    expect(ips).not.toContain('127.0.0.1')
  })

  test('falls back to no LAN aliases if interface discovery fails', () => {
    const ips = getLanIPs(() => {
      throw new Error('getifaddrs is unavailable')
    })
    expect(ips).toEqual([])
  })

  test('keeps external IPv4 aliases and ignores loopback and IPv6', () => {
    const fields = {
      mac: '00:00:00:00:00:00',
      netmask: '255.255.255.0',
      cidr: null,
      internal: false,
    }
    expect(
      getLanIPs(() => ({
        missing: undefined,
        eth0: [
          { ...fields, family: 'IPv4', address: '192.0.2.10' },
          { ...fields, family: 'IPv6', address: '2001:db8::1', scopeid: 0 },
        ],
        lo: [
          { ...fields, family: 'IPv4', address: '127.0.0.1', internal: true },
        ],
      })),
    ).toEqual(['192.0.2.10'])
  })
})
