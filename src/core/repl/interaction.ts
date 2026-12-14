/** Priority within each group is also the order of traversal. */
const requests = [
  'tool-permission',
  'prompt',
  'worker-sandbox-permission',
  'elicitation',
  'cost',
] as const

const prompts = [
  ...requests,
  'idle-return',
  'ultraplan-choice',
  'ultraplan-launch',
  'ide-onboarding',
  'model-switch',
  'undercover-callout',
  'effort-callout',
  'remote-callout',
  'lsp-recommendation',
  'plugin-hint',
  'search-extra-tools-hint',
  'desktop-upsell',
] as const

export type Dialog =
  | 'message-selector'
  | 'sandbox-permission'
  | (typeof prompts)[number]

type Interaction = {
  readonly exiting: boolean
  readonly typing: boolean
  readonly blockingPanel: boolean
  readonly pending: Readonly<Record<Dialog, boolean>>
}

export function resolveFocus({
  exiting,
  typing,
  blockingPanel,
  pending,
}: Interaction): {
  focusedInputDialog: Dialog | undefined
  hasSuppressedDialogs: boolean
} {
  // Keep the pending indicator even when a higher priority overlay owns focus.
  const hasSuppressedDialogs =
    typing &&
    (pending['sandbox-permission'] || requests.some(key => pending[key]))

  function firstEligible(): Dialog | undefined {
    if (exiting) return
    if (pending['message-selector']) return 'message-selector'
    if (typing) return
    // Sandbox approval is independent of tool panels. A background hint that
    // keeps animating must never prevent a tool waiting for input from resuming.
    if (pending['sandbox-permission']) return 'sandbox-permission'
    if (blockingPanel) return
    return prompts.find(key => pending[key])
  }
  return { focusedInputDialog: firstEligible(), hasSuppressedDialogs }
}

export function cancelTarget(
  dialog: Dialog | undefined,
  panelClosedAt: number,
  now: number,
  remote: boolean,
) {
  if (dialog === 'elicitation') return 'handled-by-dialog'
  // ESC closing a panel can also reach chat:cancel before React commits.
  if (panelClosedAt !== 0 && now - panelClosedAt < 500) return 'consume-escape'
  if (dialog === 'tool-permission' || dialog === 'prompt') return dialog
  return remote ? 'remote' : 'local'
}

/** Only a direct user interruption of the latest query may rewind history. */
export function canRestoreInterruptedPrompt(state: {
  readonly reason: unknown
  readonly queryActive: boolean
  readonly input: string
  readonly queued: number
  readonly viewingAgent: boolean
}): boolean {
  return (
    state.reason === 'user-cancel' &&
    !state.queryActive &&
    state.input === '' &&
    state.queued === 0 &&
    !state.viewingAgent
  )
}
