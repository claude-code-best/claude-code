/**
 * Time is an application dependency.
 *
 * Keeping the clock behind a port makes scheduling and expiration logic
 * deterministic in tests and prevents domain code from depending on the
 * process-wide Date implementation.
 */
export interface Clock {
  now(): Date
  nowMilliseconds(): number
}
