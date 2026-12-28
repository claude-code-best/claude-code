import type { ContentBlockParam } from '@anthropic-ai/sdk/resources/messages.mjs'
import { z } from 'zod/v4'
import { lazySchema } from './lazySchema.js'
import { permissionUpdateSchema } from './permissions/PermissionUpdateSchema.js'
import {
  cancelPipePermissionRequest,
  clearPendingPipePermissions,
  resolvePipePermissionResponse,
  setPipeRelay,
  setRelayMuted,
} from './pipePermissionRelay.js'
import {
  getPipeDisplayRole,
  isPipeControlled,
  type PipeIpcState,
  type PipeMessageHandler,
} from './pipeTransport.js'

type PipeSession = {
  machineId: string
  read: () => PipeIpcState
  update: (transform: (previous: PipeIpcState) => PipeIpcState) => void
  handleIncomingPrompt: (content: string) => boolean
}

const cancellation = lazySchema(() =>
  z.object({
    requestId: z.string().min(1),
    reason: z.string().optional(),
  }),
)

const decision = lazySchema(() => {
  const common = {
    requestId: z.string().min(1),
    feedback: z.string().optional(),
    // The SDK owns the block format. Preserve attachments without reserializing
    // them through a schema that only recognizes text and image variants.
    contentBlocks: z
      .array(
        z.custom<ContentBlockParam>(
          block =>
            !!block &&
            typeof block === 'object' &&
            'type' in block &&
            typeof block.type === 'string',
        ),
      )
      .optional(),
  }
  return z.discriminatedUnion('behavior', [
    z.object({
      ...common,
      behavior: z.literal('allow'),
      updatedInput: z.record(z.string(), z.unknown()).optional(),
      permissionUpdates: z.array(permissionUpdateSchema()).optional(),
    }),
    z.object({ ...common, behavior: z.literal('deny') }),
  ])
})

function handlePermission(
  type: 'permission_response' | 'permission_cancel',
  data?: string,
): void {
  if (!data) return
  let payload: unknown
  try {
    payload = JSON.parse(data)
  } catch {
    return
  }
  if (type === 'permission_cancel') {
    const result = cancellation().safeParse(payload)
    if (result.success)
      cancelPipePermissionRequest(result.data.requestId, result.data.reason)
    return
  }

  const result = decision().safeParse(payload)
  if (result.success) resolvePipePermissionResponse(result.data)
}

/** Process a peer message independently of React and transport startup. */
export function createPipeMessageHandler({
  machineId,
  read,
  update,
  handleIncomingPrompt,
}: PipeSession): PipeMessageHandler {
  return (msg, reply) => {
    switch (msg.type) {
      case 'ping':
        reply({ type: 'pong' })
        return
      case 'attach_request': {
        const current = read()
        if (isPipeControlled(current)) {
          reply({ type: 'attach_reject', data: 'Already controlled' })
          return
        }
        const senderMachine = msg.meta?.machineId
        const isLanPeer =
          typeof senderMachine === 'string' &&
          senderMachine.length > 0 &&
          senderMachine !== machineId
        if (!isLanPeer && current.role !== 'sub') {
          reply({
            type: 'attach_reject',
            data: 'Only sub sessions can be attached.',
          })
          return
        }
        reply({ type: 'attach_accept' })
        // The transport binds reply to the peer that sent attach_request.
        // Selecting the newest socket can misdirect permission prompts.
        setPipeRelay(reply)
        update(previous => ({
          ...previous,
          role: 'sub',
          displayRole: getPipeDisplayRole(previous),
          attachedBy: msg.from ?? 'unknown',
        }))
        return
      }
      case 'prompt':
        if (!msg.data) return
        reply(
          handleIncomingPrompt(msg.data)
            ? { type: 'prompt_ack', data: 'accepted' }
            : {
                type: 'error',
                data: 'Slave is busy and could not accept the prompt.',
              },
        )
        return
      case 'permission_cancel':
      case 'permission_response':
        handlePermission(msg.type, msg.data)
        return
      case 'relay_mute':
      case 'relay_unmute':
        setRelayMuted(msg.type === 'relay_mute')
        return
      case 'detach':
        clearPendingPipePermissions(
          'Pipe detached before permission was resolved.',
        )
        setPipeRelay(null)
        update(previous => {
          const next: PipeIpcState = {
            ...previous,
            role: previous.subIndex != null ? 'sub' : 'main',
            attachedBy: null,
          }
          return { ...next, displayRole: getPipeDisplayRole(next) }
        })
    }
  }
}
