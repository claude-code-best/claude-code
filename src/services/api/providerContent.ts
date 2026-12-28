import type {
  BetaContentBlock,
  BetaRawContentBlockDeltaEvent,
  BetaRawContentBlockStartEvent,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'

/** One accumulator per request. Tool arguments stay as JSON fragments until
 * normalizeContentFromAPI receives a completed block. */
export class ProviderContent {
  readonly #blocks = new Map<number, BetaContentBlock>()
  readonly #signatureField: string

  constructor(signatureField = 'signature') {
    this.#signatureField = signatureField
  }

  get(index: number): BetaContentBlock | undefined {
    return this.#blocks.get(index)
  }

  ordered(): BetaContentBlock[] {
    return [...this.#blocks.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, block]) => block)
  }

  accept(
    event: BetaRawContentBlockStartEvent | BetaRawContentBlockDeltaEvent,
  ): void {
    if (event.type === 'content_block_start') {
      const block = { ...event.content_block }
      switch (block.type) {
        case 'tool_use':
          block.input = ''
          break
        case 'text':
          block.text = ''
          break
        case 'thinking':
          block.thinking = ''
          block.signature = ''
          break
      }
      this.#blocks.set(event.index, block)
      return
    }
    const block = this.get(event.index)
    if (!block) return
    const { delta } = event
    switch (delta.type) {
      case 'text_delta':
        if (block.type === 'text') block.text += delta.text
        break
      case 'input_json_delta':
        if (block.type === 'tool_use' && typeof block.input === 'string')
          block.input += delta.partial_json
        break
      case 'thinking_delta':
        if (block.type === 'thinking') block.thinking += delta.thinking
        break
      case 'signature_delta':
        if (block.type === 'thinking') {
          block.signature = delta.signature
        } else {
          // Gemini preserves a continuation signature on text and tool blocks.
          Object.assign(block, { [this.#signatureField]: delta.signature })
        }
        break
    }
  }
}
