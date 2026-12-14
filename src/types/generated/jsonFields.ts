// Protobuf JSON accepts primitive input, but never a null message.
export function readJsonFields(input: unknown): Record<string, unknown> {
  if (input == null) throw new TypeError('Expected a JSON message')
  return Object(input) as Record<string, unknown>
}

export function isSet(value: unknown): boolean {
  return value !== null && value !== undefined
}
