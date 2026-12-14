import type { QueuedCommand } from '../../types/textInputTypes.js'
import type { Terminal } from '../../core/query/transitions.js'
import { getAutonomyTurnOutcome } from '../../core/query/turnPolicy.js'

interface QueuePort {
  snapshot(priority: 'next' | 'later'): QueuedCommand[]
  isSlashCommand(command: QueuedCommand): boolean
  claim(commands: QueuedCommand[]): Promise<{
    attachmentCommands: QueuedCommand[]
    staleCommands: QueuedCommand[]
    claimedCommands: QueuedCommand[]
  }>
  remove(commands: QueuedCommand[]): void
  notify(uuid: string, state: 'started' | 'completed'): void
  finalize(params: {
    commands: QueuedCommand[]
    outcome: ReturnType<typeof getAutonomyTurnOutcome>
    priority: 'later'
  }): Promise<QueuedCommand[]>
  enqueue(command: QueuedCommand): void
}

function isInline(command: QueuedCommand) {
  return command.mode === 'prompt' || command.mode === 'task-notification'
}

/**
 * A query owns only the work it claimed from the shared process queue.
 * Claim managed runs before yielding an attachment, so a consumer that stops
 * reading in the middle still releases them in the generator's finally block.
 */
export class TurnQueue {
  private readonly managed: QueuedCommand[] = []
  private readonly started: string[] = []

  constructor(private readonly queue: QueuePort) {}

  private consume(commands: QueuedCommand[]) {
    if (commands.length === 0) return
    for (const command of commands) {
      if (!command.uuid) continue
      this.started.push(command.uuid)
      this.queue.notify(command.uuid, 'started')
    }
    this.queue.remove(commands)
  }

  async claim(
    querySource: string,
    agentId: string | undefined,
    sleepRan: boolean,
  ) {
    const isMainThread =
      querySource.startsWith('repl_main_thread') || querySource === 'sdk'
    const eligible = this.queue
      .snapshot(sleepRan ? 'later' : 'next')
      .filter(command => {
        if (this.queue.isSlashCommand(command)) return false
        if (isMainThread) return command.agentId === undefined
        return (
          command.mode === 'task-notification' && command.agentId === agentId
        )
      })
    const { staleCommands, claimedCommands, attachmentCommands } =
      await this.queue.claim(eligible)
    if (staleCommands.length > 0) this.queue.remove(staleCommands)
    const managed = claimedCommands.filter(isInline)
    this.managed.push(...managed)
    this.consume(managed)

    const consumed = new Set(managed)
    return {
      commands: attachmentCommands,
      // Ordinary prompts stay queued until all attachments have been read.
      acknowledge: () =>
        this.consume(
          attachmentCommands.filter(
            command => isInline(command) && !consumed.has(command),
          ),
        ),
    }
  }

  async finalize(terminal: Terminal | undefined, failure?: { error: unknown }) {
    const next = await this.queue.finalize({
      commands: this.managed,
      outcome: failure
        ? { type: 'failed', error: failure.error }
        : getAutonomyTurnOutcome(terminal),
      priority: 'later',
    })
    for (const command of next) this.queue.enqueue(command)
  }

  /** Only normal generator completion sends the completion notification. */
  complete() {
    for (const uuid of this.started) this.queue.notify(uuid, 'completed')
  }
}
