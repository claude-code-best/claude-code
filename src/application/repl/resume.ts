/**
 * The adapter binds the target log and session ID. The use case owns ordering
 * so a failure while preparing the new session cannot publish a partial view.
 */
export interface ResumeOperations<Message, Costs> {
  readTranscript(): Message[]
  alignMode(messages: Message[]): Promise<void>
  endSession(): Promise<void>
  startSession(): Promise<Message[]>
  copyPlan(): void
  restoreContext(messages: Message[]): void
  readTargetCosts(): Costs | undefined
  saveCurrentCosts(): void
  resetCosts(): void
  switchSession(): Promise<void>
  restoreMetadata(): void
  retainWorktree(): void
  adoptWorktree(): void
  saveMode(): void
  restoreCosts(costs: Costs): void
  restoreReplacements(messages: Message[]): void
  display(messages: Message[]): void
}

export async function resumeConversation<Message, Costs>(
  mode: 'fork' | 'resume',
  operations: ResumeOperations<Message, Costs>,
): Promise<void> {
  const messages = operations.readTranscript()
  await operations.alignMode(messages)
  await operations.endSession()
  messages.push(...(await operations.startSession()))
  operations.copyPlan()
  operations.restoreContext(messages)

  // Saving writes the same config slot from which the target costs were read.
  const target = operations.readTargetCosts()
  operations.saveCurrentCosts()
  operations.resetCosts()
  await operations.switchSession()
  operations.restoreMetadata()

  // An in-session fork has neither a worktree record nor a file to adopt.
  if (mode === 'fork') operations.retainWorktree()
  else operations.adoptWorktree()
  operations.saveMode()
  if (target !== undefined) operations.restoreCosts(target)

  // The replacement index writes under the active session ID. Forked turns
  // preserve tool_use IDs, so their current index already matches.
  if (mode !== 'fork') operations.restoreReplacements(messages)
  operations.display(messages)
}
