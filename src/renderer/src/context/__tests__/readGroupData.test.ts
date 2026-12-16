// @vitest-environment happy-dom
//
// What the renderer does with the read groups and what main answers about them:
// the groups are handed to main before the store holds them, each result lands
// under its group, and a group that failed shows no row of the read before.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CURRENT_CLIENT_ZUSTAND_VERSION,
  defaultClientState,
  emptyReadGroups,
  getDummyRegisterData,
  type ReadGroup,
  type ReadGroupResult,
  type ReadGroups,
  type ReadGroupStatus
} from '@shared'
import { buildGridRows } from '@renderer/components/client/ClientGrids/RegisterGrid/gridRows'
import { ApiCall, fireEvent, recordApiCalls, stubRenderer } from './stubRenderer'

const calls: ApiCall[] = []

const holding = (id: string, address: number, length = 2): ReadGroup => ({
  id,
  name: id,
  address,
  length,
  byteOrder: 'ABCD'
})

const groups = (...holding_registers: ReadGroup[]): ReadGroups => ({
  ...emptyReadGroups(),
  holding_registers
})

const result = (
  { id, address, length }: ReadGroup,
  outcome: ReadGroupStatus['outcome'] = 'ok',
  type: ReadGroupResult['type'] = 'holding_registers'
): ReadGroupResult => ({
  groupId: id,
  type,
  status: {
    outcome,
    attemptedAt: 1,
    durationMs: 1,
    consecutiveFailures: outcome === 'ok' ? 0 : 1
  },
  rows:
    outcome === 'ok'
      ? Array.from({ length }, (_, index) => getDummyRegisterData(address + index))
      : []
})

/** What the store finds on disk, as persist writes it. */
const store = (state: Record<string, unknown>): void =>
  localStorage.setItem(
    'client.zustand',
    JSON.stringify({ state, version: CURRENT_CLIENT_ZUSTAND_VERSION })
  )

const load = async (): Promise<{
  client: () => ReturnType<typeof import('../client.zustand').useClientZustand.getState>
  data: () => ReturnType<typeof import('../data.zustand').useDataZustand.getState>
  addresses: () => number[]
}> => {
  const { useClientZustand } = await import('../client.zustand')
  const { useDataZustand } = await import('../data.zustand')
  return {
    client: () => useClientZustand.getState(),
    data: () => useDataZustand.getState(),
    // The addresses the grid shows a value at.
    addresses: (): number[] => {
      const { readGroups, registerConfig, registerMapping } = useClientZustand.getState()
      const { groupStatuses, groupRows } = useDataZustand.getState()
      return buildGridRows({
        type: registerConfig.type,
        groups: readGroups[registerConfig.type],
        statuses: groupStatuses,
        rowsByGroup: groupRows,
        mapping: registerMapping[registerConfig.type],
        mappedPointsOnly: false
      }).flatMap((row) => (row.kind === 'point' && row.data ? [row.data.id] : []))
    }
  }
}

const refuseReadGroups = (): void => {
  const underneath = window.api as unknown as Record<string, unknown>
  window.api = new Proxy(
    {},
    {
      get: (_target, name: string): unknown =>
        name === 'setReadGroups'
          ? (): Promise<undefined> => Promise.resolve(undefined)
          : underneath[name]
    }
  ) as never
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  calls.length = 0
  stubRenderer()
  recordApiCalls(calls)
})

const a = holding('a', 0)
const b = holding('b', 10)

describe('the read groups the store holds', () => {
  it('reach main at startup', async () => {
    store({ readGroups: groups(a) })

    const { client } = await load()

    expect(client().readGroups).toEqual(groups(a))
    expect(calls.find(({ method }) => method === 'setReadGroups')?.payload).toEqual(groups(a))
  })

  it('are written once main took them, and persisted', async () => {
    const { client } = await load()

    expect(await client().setReadGroups(groups(a))).toBe(true)

    expect(client().readGroups).toEqual(groups(a))
    expect(JSON.parse(localStorage.getItem('client.zustand') ?? '{}').state.readGroups).toEqual(
      groups(a)
    )
  })

  it('stay as they were when main refuses the new ones', async () => {
    const { client } = await load()
    await client().setReadGroups(groups(a))
    refuseReadGroups()

    expect(await client().setReadGroups(groups(b))).toBe(false)

    expect(client().readGroups).toEqual(groups(a))
  })
})

// persist runs `migrate` on another version alone, so a blob of this version
// reaches the repair as it was stored.
describe('a stored blob of the current version', () => {
  it('keeps the good group beside a bad one, and says a group was lost', async () => {
    store({ readGroups: groups({ ...b, length: 0 }, a) })

    const { client } = await load()

    expect(client().readGroups).toEqual(groups(a))
    expect(client().configReset?.fields).toEqual(['readGroups'])
    expect(calls.find(({ method }) => method === 'setReadGroups')?.payload).toEqual(groups(a))
  })

  it('reports nothing for groups that all read back', async () => {
    store({ readGroups: groups(a, b) })

    const { client } = await load()

    expect(client().readGroups).toEqual(groups(a, b))
    expect(client().configReset).toBeUndefined()
  })

  it('comes up with no group when it has no read groups', async () => {
    store({ name: 'bench' })

    const { client } = await load()

    expect(client().name).toBe('bench')
    expect(client().readGroups).toEqual(emptyReadGroups())
    expect(client().configReset).toBeUndefined()
  })
})

describe('a group main has read', () => {
  it('leaves no row of the read before once it times out', async () => {
    const { client, data, addresses } = await load()
    await client().setReadGroups(groups(a, b))
    fireEvent('read_group_result', result(a))
    fireEvent('read_group_result', result(b))
    expect(addresses()).toEqual([0, 1, 10, 11])

    fireEvent('read_group_result', result(a, 'timeout'))

    expect(data().groupStatuses.a?.outcome).toBe('timeout')
    expect(data().groupRows.a).toEqual([])
    expect(addresses()).toEqual([10, 11])
  })

  it('draws the visible groups in the order of the list, not of the answers', async () => {
    const { client, addresses } = await load()
    await client().setReadGroups(groups(b, { ...holding('c', 20), hidden: true }, a))

    fireEvent('read_group_result', result(a))
    fireEvent('read_group_result', result(holding('c', 20)))
    fireEvent('read_group_result', result(b))

    expect(addresses()).toEqual([10, 11, 0, 1])
  })

  it('is kept for its own type, and drawn when that type is selected', async () => {
    const { client, data, addresses } = await load()
    const coil: ReadGroup = { id: 'coil', name: 'coil', address: 5, length: 1 }
    await client().setReadGroups({ ...groups(a), coils: [coil] })
    fireEvent('read_group_result', result(a))
    fireEvent('read_group_result', result(coil, 'ok', 'coils'))
    expect(addresses()).toEqual([0, 1])

    await client().setType('coils')

    expect(addresses()).toEqual([5])
    expect(data().groupRows.a).toHaveLength(2)
  })

  it('moves the last transaction time, and a failure does not', async () => {
    const { data } = await load()

    fireEvent('read_group_result', result(a, 'exception'))
    expect(data().lastSuccessfulTransactionMillis).toBeNull()

    fireEvent('read_group_result', result(a))
    expect(data().lastSuccessfulTransactionMillis).not.toBeNull()
  })
})

describe('what a change leaves of the rows', () => {
  const loadRead = async (): ReturnType<typeof load> => {
    const loaded = await load()
    await loaded.client().setReadGroups(groups(a, b))
    fireEvent('read_group_result', result(a))
    fireEvent('read_group_result', result(b))
    return loaded
  }

  it.each<[string, ReadGroup[]]>([
    ['moved', [{ ...a, address: 40 }, b]],
    ['given another byte order', [{ ...a, byteOrder: 'DCBA' }, b]],
    ['removed', [b]]
  ])('drops those of a group that is %s, and its status', async (_change, next) => {
    const { client, data, addresses } = await loadRead()

    await client().setReadGroups(groups(...next))

    expect(Object.keys(data().groupStatuses)).toEqual(['b'])
    expect(Object.keys(data().groupRows)).toEqual(['b'])
    expect(addresses()).toEqual([10, 11])
  })

  it('keeps those of a group that is renamed or hidden', async () => {
    const { client, data, addresses } = await loadRead()

    await client().setReadGroups(groups({ ...a, name: 'Meter', hidden: true }, b))

    expect(Object.keys(data().groupRows)).toEqual(['a', 'b'])
    expect(addresses()).toEqual([10, 11])
  })

  // Both are about another device.
  it('drops every row and status when the unit id changes, of the other types as well', async () => {
    const { client, data, addresses } = await loadRead()
    fireEvent('read_group_result', result({ ...a, id: 'coil' }, 'timeout', 'coils'))

    await client().setUnitId('3')

    expect(addresses()).toEqual([])
    expect(data().groupRows).toEqual({})
    expect(data().groupStatuses).toEqual({})
  })

  it('keeps both when the unit id is the one it holds', async () => {
    const { client, data } = await loadRead()

    await client().setUnitId(String(client().connectionConfig.unitId))

    expect(Object.keys(data().groupRows)).toEqual(['a', 'b'])
    expect(Object.keys(data().groupStatuses)).toEqual(['a', 'b'])
  })

  type Store = ReturnType<typeof import('../client.zustand').useClientZustand.getState>

  /** Each endpoint field set to another value, through the setter its field calls. */
  const ENDPOINT_CHANGES: Array<[string, (client: Store) => Promise<boolean>]> = [
    ['the protocol', (client): Promise<boolean> => client.setProtocol('ModbusRtuOverTcp')],
    ['the host', (client): Promise<boolean> => client.setHost('10.0.0.9', true)],
    ['the TCP port', (client): Promise<boolean> => client.setPort('1502')],
    ['the COM port', (client): Promise<boolean> => client.setCom('/dev/ttyUSB9', true)]
  ]

  /** Each endpoint field set to the value it holds. */
  const ENDPOINT_KEPT: Array<[string, (client: Store) => Promise<boolean>]> = [
    [
      'the protocol',
      (client): Promise<boolean> => client.setProtocol(client.connectionConfig.protocol)
    ],
    [
      'the host',
      (client): Promise<boolean> => client.setHost(client.connectionConfig.tcp.host, true)
    ],
    [
      'the TCP port',
      (client): Promise<boolean> => client.setPort(String(client.connectionConfig.tcp.options.port))
    ],
    [
      'the COM port',
      (client): Promise<boolean> => client.setCom(client.connectionConfig.rtu.com, true)
    ]
  ]

  it.each(ENDPOINT_CHANGES)(
    'drops every row and status when %s changes',
    async (_field, change) => {
      const { client, data, addresses } = await loadRead()

      expect(await change(client())).toBe(true)

      expect(addresses()).toEqual([])
      expect(data().groupRows).toEqual({})
      expect(data().groupStatuses).toEqual({})
    }
  )

  it.each(ENDPOINT_KEPT)('keeps both when %s is the one it holds', async (_field, keep) => {
    const { client, data } = await loadRead()

    expect(await keep(client())).toBe(true)

    expect(Object.keys(data().groupRows)).toEqual(['a', 'b'])
    expect(Object.keys(data().groupStatuses)).toEqual(['a', 'b'])
  })

  // The field holds the blank it was cleared to, and main the host it had.
  it.each([
    [
      'host',
      (client: Store, value: string, valid: boolean): Promise<boolean> =>
        client.setHost(value, valid)
    ],
    [
      'COM port',
      (client: Store, value: string, valid: boolean): Promise<boolean> =>
        client.setCom(value, valid)
    ]
  ] as const)(
    'keeps both when the %s is cleared and the one main holds is typed again',
    async (field, set) => {
      const { client, data } = await loadRead()
      const held =
        field === 'host' ? client().connectionConfig.tcp.host : client().connectionConfig.rtu.com

      await set(client(), '', false)
      expect(await set(client(), held, true)).toBe(true)

      expect(Object.keys(data().groupStatuses)).toEqual(['a', 'b'])
    }
  )

  it.each([
    [
      'host',
      (client: Store, value: string, valid: boolean): Promise<boolean> =>
        client.setHost(value, valid)
    ],
    [
      'COM port',
      (client: Store, value: string, valid: boolean): Promise<boolean> =>
        client.setCom(value, valid)
    ]
  ] as const)('drops both when the %s is cleared and another one is typed', async (_field, set) => {
    const { client, data } = await loadRead()

    await set(client(), '', false)
    expect(await set(client(), 'another', true)).toBe(true)

    expect(data().groupStatuses).toEqual({})
  })

  // The byte order is what a new group starts with. Every group there is has
  // its own, so the rows on screen are still right.
  it('keeps them through a new default byte order, and asks for no read', async () => {
    const { client, data, addresses } = await loadRead()
    data().setClientState({ ...defaultClientState, connectState: 'connected' })
    calls.length = 0

    expect(await client().setByteOrder('DCBA')).toBe(true)

    expect(calls.map(({ method }) => method)).toEqual(['updateRegisterConfig'])
    expect(addresses()).toEqual([0, 1, 10, 11])
  })
})

describe('the connection health', () => {
  it('is what main pushed last', async () => {
    const { data } = await load()
    expect(data().connectionHealth).toEqual({ lastResponseAt: undefined, reconnectAttempt: 0 })

    fireEvent('connection_health', { lastResponseAt: 5, reconnectAttempt: 2 })

    expect(data().connectionHealth).toEqual({ lastResponseAt: 5, reconnectAttempt: 2 })
  })

  // A scan answers once per request, which can be thousands a second.
  it.each(['scanningRegisters', 'scanningUnitIds'] as const)(
    'is written on a timer while %s, and at once when it ends',
    async (scanning) => {
      vi.useFakeTimers()
      const { data } = await load()
      const connected = { ...defaultClientState, connectState: 'connected' }
      fireEvent('client_state', { ...connected, [scanning]: true })

      fireEvent('connection_health', { lastResponseAt: 5, reconnectAttempt: 0 })
      fireEvent('connection_health', { lastResponseAt: 6, reconnectAttempt: 0 })
      expect(data().connectionHealth.lastResponseAt).toBeUndefined()
      vi.advanceTimersByTime(100)
      expect(data().connectionHealth.lastResponseAt).toBe(6)

      fireEvent('connection_health', { lastResponseAt: 7, reconnectAttempt: 0 })
      fireEvent('client_state', connected)
      expect(data().connectionHealth.lastResponseAt).toBe(7)
      vi.useRealTimers()
    }
  )
})
