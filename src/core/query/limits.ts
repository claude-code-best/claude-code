export type QueryLimit =
  | { subtype: 'error_max_budget_usd'; budget: number }
  | { subtype: 'error_max_structured_output_retries'; retries: number }

/** Budget exhaustion takes precedence when the same event hits both limits. */
export function queryLimit(input: {
  budget?: number
  totalCost?: number
  structuredOutput?: { calls: number; maxRetries: number }
}): QueryLimit | undefined {
  if (
    input.budget !== undefined &&
    input.totalCost !== undefined &&
    input.totalCost >= input.budget
  ) {
    return { subtype: 'error_max_budget_usd', budget: input.budget }
  }
  if (
    input.structuredOutput &&
    input.structuredOutput.calls >= input.structuredOutput.maxRetries
  ) {
    return {
      subtype: 'error_max_structured_output_retries',
      retries: input.structuredOutput.maxRetries,
    }
  }
  return undefined
}
