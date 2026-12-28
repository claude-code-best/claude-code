import { expect, test } from 'bun:test'
import { GrowthbookExperimentEvent as Event } from '../generated/events_mono/growthbook/v1/growthbook_experiment_event.js'
import { PublicApiAuth } from '../generated/events_mono/common/v1/auth.js'
import { Timestamp } from '../generated/google/protobuf/timestamp.js'

test('nested protobuf JSON retains timestamps, identifiers and numeric conversion', () => {
  const event = Event.fromJSON({
    timestamp: '2024-04-01T10:00:00.123Z',
    variation_id: '5',
    auth: { account_id: '42', account_uuid: 'abc' },
  })
  expect(event.variation_id).toBe(5)
  expect(event.auth?.account_id).toBe(42)
  expect(event.timestamp?.toISOString()).toBe('2024-04-01T10:00:00.123Z')
  expect(Event.fromJSON(Event.toJSON(event))).toEqual(event)
})
test('protobuf defaults survive partial or null fields and reject missing envelopes', () => {
  expect(Timestamp.fromJSON({ nanos: null })).toEqual({ seconds: 0, nanos: 0 })
  expect(PublicApiAuth.fromJSON({ account_uuid: null })).toEqual(
    PublicApiAuth.create(),
  )
  expect(() => Timestamp.fromJSON(null)).toThrow(TypeError)
})
