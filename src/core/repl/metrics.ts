export interface RequestMetrics {
  readonly ttftMs: number
  readonly firstTokenTime: number
  readonly responseLengthBaseline: number
  lastTokenTime: number
  endResponseLength: number
}

function median(values: number[]): number {
  const sorted = values.sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
    : sorted[mid]!
}

/** Four characters per token, measured over active generation for each request. */
export function summarizeRequests(entries: readonly RequestMetrics[]) {
  if (entries.length === 0) return undefined
  const rates = entries.map(entry => {
    const tokens = Math.round(
      (entry.endResponseLength - entry.responseLengthBaseline) / 4,
    )
    const samplingMs = entry.lastTokenTime - entry.firstTokenTime
    return samplingMs > 0 ? Math.round(tokens / (samplingMs / 1000)) : 0
  })
  return {
    ttftMs: median(entries.map(entry => entry.ttftMs)),
    otps: median(rates),
    isP50: entries.length > 1,
  }
}
