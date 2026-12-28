import type { Message } from '../../types/message.js'

function isStop(event: unknown): event is 'Stop' | 'SubagentStop' {
  return event === 'Stop' || event === 'SubagentStop'
}

function readStopHook(row: Message) {
  if (row.type !== 'progress') return
  const data = row.data
  if (
    !data ||
    typeof data !== 'object' ||
    !('type' in data) ||
    data.type !== 'hook_progress' ||
    !('hookEvent' in data) ||
    !isStop(data.hookEvent)
  )
    return
  return {
    event: data.hookEvent,
    status:
      'statusMessage' in data && typeof data.statusMessage === 'string'
        ? data.statusMessage
        : undefined,
    command:
      'command' in data && typeof data.command === 'string'
        ? data.command
        : undefined,
  }
}

/** Only show activity for the last execution until its summary lands. */
export function stopHookStatus(
  messages: readonly Message[],
  formatCommand?: (command: string) => string,
): string | null {
  const latest = messages.findLast(row => readStopHook(row) !== undefined)
  const id = latest?.toolUseID
  if (!id) return null
  let completed = 0
  const hooks: NonNullable<ReturnType<typeof readStopHook>>[] = []
  for (const row of messages) {
    if (
      row.type === 'system' &&
      row.subtype === 'stop_hook_summary' &&
      row.toolUseID === id
    )
      return null
    if (
      row.type === 'attachment' &&
      row.attachment?.toolUseID === id &&
      isStop(row.attachment.hookEvent)
    )
      completed++
    if (row.toolUseID !== id) continue
    const hook = readStopHook(row)
    if (hook) hooks.push(hook)
  }
  const total = hooks.length
  const custom = hooks.find(hook => hook.status)?.status
  const counter = total > 1 ? ` ${completed}/${total}` : ''
  if (custom) return `${custom}…${counter}`
  if (!formatCommand && total > 1) return `running stop hooks…${counter}`
  const kind = hooks[0]?.event === 'SubagentStop' ? 'subagent stop' : 'stop'
  const command = hooks[completed]?.command
  const label = command && formatCommand ? ` '${formatCommand(command)}'` : ''
  return `running ${kind} hook${label}${counter ? '…' + counter : ''}`
}
