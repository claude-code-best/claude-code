import type { BetaRawMessageStreamEvent } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import { EMPTY_USAGE, type NonNullableUsage } from '@ant/model-provider/types'
import {
  accumulateUsage,
  updateUsage,
} from '../services/api/usageAccounting.js'

/** Usage deltas are cumulative within a message. Only message_stop commits. */
export class StreamUsage {
  private current: NonNullableUsage = EMPTY_USAGE
  stopReason: string | null = null

  constructor(public total: NonNullableUsage) {}

  record(event: BetaRawMessageStreamEvent) {
    switch (event.type) {
      case 'message_start':
        this.current = updateUsage(EMPTY_USAGE, event.message.usage)
        break
      case 'message_delta':
        this.current = updateUsage(this.current, event.usage)
        this.stopReason = event.delta.stop_reason ?? this.stopReason
        break
      case 'message_stop':
        this.total = accumulateUsage(this.total, this.current)
        break
    }
  }
}
