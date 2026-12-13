import { describe, expect, test } from 'bun:test'
import {
  ExitPlanModeScanner,
  ULTRAPLAN_TELEPORT_SENTINEL,
} from '../exitPlanModeScanner.js'

const request = {
  type: 'assistant',
  message: {
    content: [{ type: 'tool_use', name: 'ExitPlanMode', id: 'plan' }],
  },
}

function response(content: unknown, is_error: unknown = false) {
  return {
    type: 'user',
    message: {
      content: [
        { type: 'tool_result', tool_use_id: 'plan', is_error, content },
      ],
    },
  }
}

describe('ExitPlanModeScanner', () => {
  test('keeps approvals across pages and ignores malformed records', () => {
    const scanner = new ExitPlanModeScanner()
    expect(
      scanner.ingest([
        { type: 'assistant' },
        request,
        { type: 'user', message: { content: [null] } },
      ]),
    ).toEqual({ kind: 'pending' })
    expect(
      scanner.ingest([response('## Approved Plan:\nno', 'false')]),
    ).toEqual({ kind: 'pending' })
    expect(
      scanner.ingest([
        response([
          { type: 'text', text: '## Approved Plan (edited by user):\nyes' },
        ]),
        { type: 'result', subtype: 'error' },
      ]),
    ).toEqual({ kind: 'approved', plan: 'yes' })
  })
  test('separates local teleport from rejection', () => {
    const scanner = new ExitPlanModeScanner()
    expect(
      scanner.ingest([
        request,
        response(ULTRAPLAN_TELEPORT_SENTINEL + '\nlocal', true),
      ]),
    ).toEqual({ kind: 'teleport', plan: 'local' })
    expect(scanner.ingest([response('revise', true)])).toEqual({
      kind: 'rejected',
      id: 'plan',
    })
    expect(scanner.ingest([])).toEqual({ kind: 'unchanged' })
    expect(scanner.rejectCount).toBe(1)
  })
  test('never treats an unmarked result as approval', () => {
    const scanner = new ExitPlanModeScanner()
    expect(() => scanner.ingest([request, response('yes')])).toThrow('marker')
  })
})
