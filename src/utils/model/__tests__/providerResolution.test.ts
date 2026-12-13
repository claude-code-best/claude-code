import { describe, expect, test } from 'bun:test'
import {
  isFirstPartyBaseUrl,
  resolveApiProvider,
  type ProviderEnvironment,
} from '../providerResolution.js'

const withFlags = (values: Record<string, string>): ProviderEnvironment =>
  values

describe('resolveApiProvider', () => {
  test('defaults to the first-party API', () => {
    expect(resolveApiProvider({ env: {} })).toBe('firstParty')
  })

  test('uses explicit model settings before environment flags', () => {
    expect(
      resolveApiProvider({
        modelType: 'gemini',
        env: withFlags({ CLAUDE_CODE_USE_BEDROCK: '1' }),
      }),
    ).toBe('gemini')
  })

  test('preserves the environment precedence order', () => {
    expect(
      resolveApiProvider({
        env: withFlags({
          CLAUDE_CODE_USE_GEMINI: 'true',
          CLAUDE_CODE_USE_VERTEX: 'yes',
          CLAUDE_CODE_USE_BEDROCK: '1',
        }),
      }),
    ).toBe('bedrock')
  })

  test('accepts common truthy flag values and ignores false values', () => {
    expect(
      resolveApiProvider({
        env: withFlags({ CLAUDE_CODE_USE_OPENAI: 'on' }),
      }),
    ).toBe('openai')
    expect(
      resolveApiProvider({
        env: withFlags({ CLAUDE_CODE_USE_OPENAI: '0' }),
      }),
    ).toBe('firstParty')
  })

  test('treats anthropic settings as first-party', () => {
    expect(resolveApiProvider({ modelType: 'anthropic', env: {} })).toBe(
      'firstParty',
    )
  })
})

describe('isFirstPartyBaseUrl', () => {
  test('accepts the default and first-party hosts', () => {
    expect(isFirstPartyBaseUrl({ baseUrl: undefined })).toBe(true)
    expect(isFirstPartyBaseUrl({ baseUrl: 'https://api.anthropic.com' })).toBe(
      true,
    )
  })

  test('accepts staging only for ant users', () => {
    expect(
      isFirstPartyBaseUrl({
        baseUrl: 'https://api-staging.anthropic.com',
        userType: 'ant',
      }),
    ).toBe(true)
    expect(
      isFirstPartyBaseUrl({
        baseUrl: 'https://api-staging.anthropic.com',
        userType: 'consumer',
      }),
    ).toBe(false)
  })

  test('rejects malformed and third-party URLs', () => {
    expect(isFirstPartyBaseUrl({ baseUrl: 'not-a-url' })).toBe(false)
    expect(isFirstPartyBaseUrl({ baseUrl: 'https://proxy.example.com' })).toBe(
      false,
    )
  })
})
