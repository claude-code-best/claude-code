import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from 'bun:test'

// Mock dgram before importing LanBeacon
const mockSocket = {
  on: mock(() => mockSocket),
  bind: mock((port: number, cb: () => void) => cb()),
  addMembership: mock(() => {}),
  setMulticastInterface: mock(() => {}),
  setMulticastTTL: mock(() => {}),
  setBroadcast: mock(() => {}),
  dropMembership: mock(() => {}),
  send: mock(() => {}),
  close: mock(() => {}),
}

// Spread+flag pattern: previously this was a bare `mock.module('dgram', ...)`
// which leaked the stub createSocket into every later test file in the
// process via Bun's last-write-wins module mock cache. Spread real dgram
// + gate the stub behind useLanBeaconDgramStubs so other tests see real UDP.
let useLanBeaconDgramStubs = false
// Tests can swap in a factory to get a fresh socket object per createSocket()
// call — needed to exercise socket-identity races (stop(); start() while a
// bind callback is still pending).
let stubSocketFactory: () => typeof mockSocket = () => mockSocket
mock.module('dgram', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const real = require('node:dgram') as Record<string, unknown>
  return {
    ...real,
    default: real,
    createSocket: ((...args: unknown[]) =>
      useLanBeaconDgramStubs
        ? stubSocketFactory()
        : (real.createSocket as (...a: unknown[]) => unknown)(
            ...args,
          )) as typeof real.createSocket,
  }
})

beforeAll(() => {
  useLanBeaconDgramStubs = true
})
afterAll(() => {
  useLanBeaconDgramStubs = false
})

const { LanBeacon } = await import('../lanBeacon.js')

type MockCall = [string, ...unknown[]]

function getMessageHandler():
  | ((msg: Buffer, rinfo: { address: string; port: number }) => void)
  | undefined {
  const calls = mockSocket.on.mock.calls as unknown as MockCall[]
  const call = calls.find(c => c[0] === 'message')
  return call?.[1] as
    | ((msg: Buffer, rinfo: { address: string; port: number }) => void)
    | undefined
}

describe('LanBeacon', () => {
  let beacon: InstanceType<typeof LanBeacon>

  const announceData = {
    pipeName: 'cli-test1234',
    machineId: 'machine-abc',
    hostname: 'test-host',
    ip: '192.168.1.10',
    tcpPort: 7100,
    role: 'main' as const,
  }

  beforeEach(() => {
    mockSocket.on.mockClear()
    mockSocket.bind.mockClear()
    mockSocket.send.mockClear()
    mockSocket.close.mockClear()
    mockSocket.addMembership.mockClear()
    mockSocket.dropMembership.mockClear()
    beacon = new LanBeacon(announceData)
  })

  afterEach(() => {
    beacon.stop()
  })

  test('start initializes socket and sends first announce', () => {
    beacon.start()
    expect(mockSocket.bind).toHaveBeenCalledTimes(1)
    expect(mockSocket.addMembership).toHaveBeenCalledWith(
      '224.0.71.67',
      '192.168.1.10',
    )
    expect(mockSocket.setMulticastTTL).toHaveBeenCalledWith(1)
    // First announce sent immediately
    expect(mockSocket.send).toHaveBeenCalled()
  })

  test('getPeers returns empty map initially', () => {
    beacon.start()
    expect(beacon.getPeers().size).toBe(0)
  })

  test('stop closes socket and clears peers', () => {
    beacon.start()
    beacon.stop()
    expect(mockSocket.close).toHaveBeenCalled()
  })

  test('belated bind callback after stop() creates no orphan timers', () => {
    // Simulate the async bind race: real dgram invokes the bind callback
    // asynchronously, so stop() can run before it fires. The callback must
    // bail out instead of creating timers that stop() can no longer clear.
    const originalBind = mockSocket.bind
    let pendingBindCb: (() => void) | null = null
    mockSocket.bind = mock((_port: number, cb: () => void) => {
      pendingBindCb = cb
    }) as unknown as typeof mockSocket.bind

    try {
      const raceBeacon = new LanBeacon(announceData)
      raceBeacon.start()
      raceBeacon.stop()

      // The bind callback fires after stop() already ran.
      const belatedCb = pendingBindCb as (() => void) | null
      belatedCb?.()

      expect(
        (raceBeacon as unknown as { announceTimer: unknown }).announceTimer,
      ).toBeNull()
      expect(
        (raceBeacon as unknown as { cleanupTimer: unknown }).cleanupTimer,
      ).toBeNull()
      expect((raceBeacon as unknown as { socket: unknown }).socket).toBeNull()
    } finally {
      mockSocket.bind = originalBind
    }
  })

  test('restart after stop recreates timers', () => {
    beacon.start()
    beacon.stop()
    expect(
      (beacon as unknown as { announceTimer: unknown }).announceTimer,
    ).toBeNull()

    beacon.start()
    expect(mockSocket.bind).toHaveBeenCalledTimes(2)
    expect(
      (beacon as unknown as { announceTimer: unknown }).announceTimer,
    ).not.toBeNull()
  })

  test('belated bind callback of a superseded socket cannot pollute the new cycle', () => {
    // Regression: stop(); start() while the first bind is still pending. The
    // stale callback must bail out on socket identity — otherwise it would
    // add membership on the NEW socket before it is bound and create timers
    // before the new cycle's own bind completes.
    const createdSockets: Array<Record<string, unknown>> = []
    const pendingBindCbs: Array<() => void> = []
    const makeSocket = () => {
      const s = {
        on: mock(() => s),
        bind: mock((_port: number, cb: () => void) => {
          pendingBindCbs.push(cb)
        }),
        addMembership: mock(() => {}),
        setMulticastInterface: mock(() => {}),
        setMulticastTTL: mock(() => {}),
        setBroadcast: mock(() => {}),
        dropMembership: mock(() => {}),
        send: mock(() => {}),
        close: mock(() => {}),
      }
      createdSockets.push(s)
      return s
    }
    const originalFactory = stubSocketFactory
    stubSocketFactory = makeSocket as unknown as typeof stubSocketFactory

    let raceBeacon: InstanceType<typeof LanBeacon> | null = null
    try {
      raceBeacon = new LanBeacon(announceData)
      raceBeacon.start() // socket A, bind deferred
      raceBeacon.stop() // closes A
      raceBeacon.start() // socket B, bind deferred

      expect(createdSockets.length).toBe(2)

      // Socket A's belated bind callback fires after B was installed.
      pendingBindCbs[0]?.()
      expect(createdSockets[0]!.addMembership).not.toHaveBeenCalled()
      expect(
        (raceBeacon as unknown as { announceTimer: unknown }).announceTimer,
      ).toBeNull()

      // Socket B's own bind callback still completes the new cycle.
      pendingBindCbs[1]?.()
      expect(createdSockets[1]!.addMembership).toHaveBeenCalled()
      expect(
        (raceBeacon as unknown as { announceTimer: unknown }).announceTimer,
      ).not.toBeNull()
    } finally {
      stubSocketFactory = originalFactory
      raceBeacon?.stop()
    }
  })

  test('dropMembership passes the same local interface as addMembership', () => {
    beacon.start()
    beacon.stop()
    expect(mockSocket.dropMembership).toHaveBeenCalledWith(
      '224.0.71.67',
      '192.168.1.10',
    )
  })

  test('processes incoming announce from different peer', () => {
    beacon.start()

    const messageHandler = getMessageHandler()
    if (!messageHandler) return

    const peerAnnounce = JSON.stringify({
      proto: 'claude-pipe-v1',
      pipeName: 'cli-peer5678',
      machineId: 'machine-xyz',
      hostname: 'peer-host',
      ip: '192.168.1.20',
      tcpPort: 7102,
      role: 'sub',
      ts: Date.now(),
    })

    let discoveredPeer: any = null
    beacon.on('peer-discovered', (peer: any) => {
      discoveredPeer = peer
    })

    messageHandler(Buffer.from(peerAnnounce), {
      address: '192.168.1.20',
      port: 7101,
    })

    expect(beacon.getPeers().size).toBe(1)
    expect(beacon.getPeers().has('cli-peer5678')).toBe(true)
    expect(discoveredPeer).not.toBeNull()
    expect(discoveredPeer.pipeName).toBe('cli-peer5678')
  })

  test('ignores self-announces', () => {
    beacon.start()

    const messageHandler = getMessageHandler()
    if (!messageHandler) return

    const selfAnnounce = JSON.stringify({
      proto: 'claude-pipe-v1',
      pipeName: 'cli-test1234', // same as our pipeName
      machineId: 'machine-abc',
      hostname: 'test-host',
      ip: '192.168.1.10',
      tcpPort: 7100,
      role: 'main',
      ts: Date.now(),
    })

    messageHandler(Buffer.from(selfAnnounce), {
      address: '192.168.1.10',
      port: 7101,
    })
    expect(beacon.getPeers().size).toBe(0)
  })

  test('ignores non-claude-pipe protocol messages', () => {
    beacon.start()

    const messageHandler = getMessageHandler()
    if (!messageHandler) return

    const foreignMessage = JSON.stringify({
      proto: 'something-else',
      pipeName: 'cli-foreign',
    })

    messageHandler(Buffer.from(foreignMessage), {
      address: '192.168.1.30',
      port: 7101,
    })
    expect(beacon.getPeers().size).toBe(0)
  })

  test('updateAnnounce changes role', () => {
    beacon.updateAnnounce({ role: 'sub' })
    beacon.start()
    // The send call should include the updated role
    const sendCalls = mockSocket.send.mock.calls as unknown as [
      Buffer,
      ...unknown[],
    ][]
    const sendCall = sendCalls[0]
    if (sendCall) {
      const payload = JSON.parse(sendCall[0].toString())
      expect(payload.role).toBe('sub')
    }
  })
})
