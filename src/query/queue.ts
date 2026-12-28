import { TurnQueue } from '../application/query/turnQueue.js'
import {
  claimConsumableQueuedAutonomyCommands,
  finalizeAutonomyCommandsForTurn,
} from '../utils/autonomyQueueLifecycle.js'
import { notifyCommandLifecycle } from '../utils/commandLifecycle.js'
import {
  enqueue,
  remove,
  getCommandsByMaxPriority,
  isSlashCommand,
} from '../utils/messageQueueManager.js'

export function createTurnQueue() {
  return new TurnQueue({
    snapshot: getCommandsByMaxPriority,
    isSlashCommand,
    claim: claimConsumableQueuedAutonomyCommands,
    remove,
    notify: notifyCommandLifecycle,
    finalize: finalizeAutonomyCommandsForTurn,
    enqueue,
  })
}
