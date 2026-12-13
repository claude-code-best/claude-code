/** Small logging boundary shared by application services. */
export interface Logger {
  debug(message: string, context?: Readonly<Record<string, unknown>>): void
  info(message: string, context?: Readonly<Record<string, unknown>>): void
  warn(message: string, context?: Readonly<Record<string, unknown>>): void
  error(
    message: string,
    error?: unknown,
    context?: Readonly<Record<string, unknown>>,
  ): void
}
