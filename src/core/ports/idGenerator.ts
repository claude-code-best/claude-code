/** Generates identifiers for entities created by the application. */
export interface IdGenerator {
  next(): string
}
