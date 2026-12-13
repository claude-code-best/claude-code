import type { Message } from '../../types/message.js'

export interface TranscriptPort {
  record(messages: Message[]): Promise<unknown>
  flush(): Promise<unknown>
  eager(): boolean
  bare(): boolean
}

/**
 * A conversation owns the mutable store, each submission owns a snapshot.
 * Writes before the first response make interrupted sessions resumable.
 */
export class TurnTranscript {
  readonly messages: Message[]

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
      void persisted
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
    if (message.type === 'assistant') void pending
    else await pending
  }

  // Progress and attachments are kept in the persistent transcript for
  // correct parent linkage, but are never used to select the final reply.
  recordAuxiliary(message: Message) {
    if (!this.port) return
    this.messages.push(message)
    void this.port.record(this.messages)
  }

  compact(store: Message[]) {
    // Both stores already contain the just-pushed compact boundary.
    if (store.length > 1) store.splice(0, store.length - 1)
    if (this.messages.length > 1)
      this.messages.splice(0, this.messages.length - 1)
  }
}
