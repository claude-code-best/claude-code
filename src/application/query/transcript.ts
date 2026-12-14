import type { Message } from '../../types/message.js'

export interface TranscriptPort {
  record(messages: Message[]): Promise<unknown>
  flush(): Promise<unknown>
  remove(uuid: Message['uuid']): Promise<void>
  reportError(error: unknown): void
  eager(): boolean
  bare(): boolean
}

/**
 * A conversation owns the mutable store, each submission owns a snapshot.
 * Writes before the first response make interrupted sessions resumable.
 */
export class TurnTranscript {
  readonly messages: Message[]
  private readonly backgroundWrites = new Set<Promise<unknown>>()

  private track(write: Promise<unknown>) {
    this.backgroundWrites.add(write)
    const done = () => {
      this.backgroundWrites.delete(write)
    }
    void write.then(done, error => {
      done()
      this.port?.reportError(error)
    })
  }

  constructor(
    store: Message[],
    private readonly port?: TranscriptPort,
  ) {
    this.messages = [...store]
  }

  async persistInput() {
    if (!this.port) return
    const persisted = this.port.record(this.messages)
    if (this.port.bare()) {
      this.track(persisted)
      return
    }
    await persisted
    await this.flush()
  }

  async flush() {
    if (this.port?.eager()) await this.port.flush()
  }

  async persistLocalCommand() {
    if (!this.port) return
    await this.port.record(this.messages)
    await this.flush()
  }

  // The preserved segment must be durable before the compact boundary.
  // Otherwise resume could restore an entire unbounded conversation.
  async recordMessage(
    message: Message,
    store: Message[],
    preservedTail?: string,
  ) {
    if (this.port && preservedTail) {
      const tailIndex = store.findLastIndex(
        previous => previous.uuid === preservedTail,
      )
      if (tailIndex !== -1)
        await this.port.record(store.slice(0, tailIndex + 1))
    }
    this.messages.push(message)
    if (!this.port) return
    const pending = this.port.record(this.messages)
    // Streaming mutates usage and stop_reason on the last assistant message
    // after it was yielded. Keep the generator flowing until message_delta.
    if (message.type === 'assistant') this.track(pending)
    else await pending
  }

  // Progress and attachments are kept in the persistent transcript for
  // correct parent linkage, but are never used to select the final reply.
  recordAuxiliary(message: Message) {
    if (!this.port) return
    this.messages.push(message)
    this.track(this.port.record(this.messages))
  }

  /**
   * A fallback can arrive before the previous content block is on disk.
   * Wait for pending appends only on rollback, then remove the same UUID from
   * both views and the local file before linking the replacement response.
   * Observer projections may be cloned, so object identity is insufficient.
   */
  async discardAssistant(store: Message[], target: unknown) {
    if (!target || typeof target !== 'object' || !('uuid' in target)) return
    const matches = (message: Message) =>
      message.type === 'assistant' && message.uuid === target.uuid
    const index = this.messages.findLastIndex(matches)
    if (index < 0) return
    const [discarded] = this.messages.splice(index, 1)
    const storeIndex = store.findLastIndex(matches)
    if (storeIndex >= 0) store.splice(storeIndex, 1)
    if (!this.port || !discarded) return
    await Promise.allSettled(this.backgroundWrites)
    await this.port.flush()
    await this.port.remove(discarded.uuid)
  }

  compact(store: Message[]) {
    // Both stores already contain the just-pushed compact boundary.
    if (store.length > 1) store.splice(0, store.length - 1)
    if (this.messages.length > 1)
      this.messages.splice(0, this.messages.length - 1)
  }
}
