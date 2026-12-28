import { describe, expect, test } from 'bun:test'
import {
  type APIProvider,
  isThirdPartyAPIProvider,
} from '../providerClassification.js'

import {
  resolveApiProvider,
  isFirstPartyBaseUrl,
} from '../providerResolution.js'

describe('isThirdPartyAPIProvider', () => {
  test('returns false only for the first-party Anthropic provider', () => {
    expect(isThirdPartyAPIProvider('firstParty')).toBe(false)
  })

  for (const provider of [
    'bedrock',
    'vertex',
    'foundry',
    'openai',
    'gemini',
    'grok',
  ] as const satisfies readonly APIProvider[]) {
    test(`returns true for ${provider}`, () => {
      expect(isThirdPartyAPIProvider(provider)).toBe(true)
    })
  }

  for (const modelType of ['openai', 'gemini', 'grok'] as const) {
    test(`classifies settings modelType=${modelType} as third-party`, () => {
      expect(
        isThirdPartyAPIProvider(resolveApiProvider({ modelType, env: {} })),
      ).toBe(true)
    })
  }
})

describe('environment provider precedence', () => {
  // Exercise production selection over all combinations, including flags that
  // compete with a configured compatibility protocol.
  const priority = [
    'bedrock',
    'vertex',
    'foundry',
    'openai',
    'gemini',
    'grok',
  ] as const
  for (let mask = 0; mask < 2 ** priority.length; mask++) {
    const enabled = priority.filter((_, i) => mask & (1 << i))
    test(enabled.join(' + ') || 'no flags', () => {
      const env = Object.fromEntries(
        enabled.map(provider => [
          'CLAUDE_CODE_USE_' + provider.toUpperCase(),
          '1',
        ]),
      )
      const expected = enabled[0] ?? 'firstParty'
      expect(resolveApiProvider({ env })).toBe(expected)
      expect(resolveApiProvider({ modelType: 'anthropic', env })).toBe(expected)
      for (const modelType of ['gemini', 'grok', 'openai'] as const) {
        expect(resolveApiProvider({ modelType, env })).toBe(modelType)
      }
    })
  }
  for (const flag of ['true', 'on', 'YES', ' 1 ']) {
    test('accepts ' + JSON.stringify(flag), () => {
      expect(
        resolveApiProvider({ env: { CLAUDE_CODE_USE_OPENAI: flag } }),
      ).toBe('openai')
    })
  }
  for (const flag of ['false', 'off', '0', '', 'unknown']) {
    test('ignores ' + JSON.stringify(flag), () => {
      expect(
        resolveApiProvider({ env: { CLAUDE_CODE_USE_BEDROCK: flag } }),
      ).toBe('firstParty')
    })
  }
})

describe('first party URL selection', () => {
  for (const baseUrl of [
    undefined,
    '',
    'https://api.anthropic.com',
    'https://api.anthropic.com/v1',
    'https://api.anthropic.com/',
  ]) {
    test('accepts ' + (baseUrl ?? 'default host'), () => {
      expect(isFirstPartyBaseUrl({ baseUrl })).toBe(true)
    })
  }
  for (const baseUrl of [
    'bad-url',
    'https://my-proxy.com',
    'https://evil-api.anthropic.com',
    'https://api.anthropic.com:8080',
    'https://api-staging.anthropic.com',
  ]) {
    test('rejects ' + baseUrl, () => {
      expect(isFirstPartyBaseUrl({ baseUrl })).toBe(false)
    })
  }
  test('accepts staging for internal users', () => {
    expect(
      isFirstPartyBaseUrl({
        baseUrl: 'https://api-staging.anthropic.com',
        userType: 'ant',
      }),
    ).toBe(true)
  })
})
