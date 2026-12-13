// @vitest-environment happy-dom
//
// What a scan found is held beside the read groups, one scan per register type,
// until it is cleared, made into read groups or scanned again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  emptyReadGroups,
  getDummyRegisterData,
  groupsFromAddresses,
  MAX_READ_GROUPS_PER_TYPE,
  type ReadGroup,
  type RegisterType
} from '@shared'
import { type ApiCall, fireEvent, recordApiCalls, stubRenderer } from './stubRenderer'

const { enqueueSnackbar } = vi.hoisted(() => ({ enqueueSnackbar: vi.fn() }))
vi.mock('notistack', () => ({ enqueueSnackbar }))

const SCAN_FLUSH_MS = 100
const AT = new Date(2026, 11, 14, 12, 10, 22).getTime()

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(AT)
  localStorage.clear()
  enqueueSnackbar.mockClear()
  stubRenderer()
})

afterEach(() => {
  vi.useRealTimers()
})

type Client = ReturnType<(typeof import('../client.zustand'))['useClientZustand']['getState']>
type Data = ReturnType<(typeof import('../data.zustand'))['useDataZustand']['getState']>

/** Both stores, with holding registers on screen. */
const load = async (): Promise<{ client: () => Client; data: () => Data }> => {
  const { useClientZustand } = await import('../client.zustand')
  const { useDataZustand } = await import('../data.zustand')
  expect(useClientZustand.getState().registerConfig.type).toBe('holding_registers')
  return { client: useClientZustand.getState, data: useDataZustand.getState }
}

const start = (type: RegisterType, range: [number, number]): void =>
  fireEvent('scan_started', { type, range })

const find = (addresses: number[]): void => {
  fireEvent('register_data', addresses.map(getDummyRegisterData))
  vi.advanceTimersByTime(SCAN_FLUSH_MS)
}

const addresses = (data: Data, type: RegisterType): number[] | undefined =>
  data.scanGroups[type]?.rows.map(({ id }) => id)

const group = (id: string, address: number): ReadGroup => ({
  id,
  name: id,
  address,
  length: 1,
  byteOrder: 'ABCD'
})

/** What a group asks for and is called, without the id made for it. */
const withoutId = (made: ReadGroup): ReadGroup => ({ ...made, id: '' })

describe('a scan', () => {
  it('fills the scan group of its type, and no read group', async () => {
    const { data } = await load()

    start('holding_registers', [0, 99])
    expect(data().scanGroups.holding_registers).toEqual({
      type: 'holding_registers',
      range: [0, 99],
      scannedAt: AT,
      rows: []
    })
    find([3, 4])
    find([50])

    expect(addresses(data(), 'holding_registers')).toEqual([3, 4, 50])
    expect(data().groupRows).toEqual({})
    expect(data().groupStatuses).toEqual({})
  })

  // A scan asked for over MCP names its own register type.
  it('of a type that is not on screen fills the group of that type', async () => {
    const { client, data } = await load()

    start('coils', [10, 19])
    find([12])

    expect(client().registerConfig.type).toBe('holding_registers')
    expect(data().scanGroups.coils).toMatchObject({ type: 'coils', range: [10, 19] })
    expect(addresses(data(), 'coils')).toEqual([12])
    expect(data().scanGroups.holding_registers).toBeUndefined()
  })

  it('takes the place of the last one of its type, the rows still waiting included', async () => {
    const { data } = await load()
    start('coils', [0, 9])
    find([1])
    start('holding_registers', [0, 99])
    find([3])
    fireEvent('register_data', [getDummyRegisterData(4)])

    start('holding_registers', [0, 199])
    find([150])

    expect(data().scanGroups.holding_registers?.range).toEqual([0, 199])
    expect(addresses(data(), 'holding_registers')).toEqual([150])
    expect(addresses(data(), 'coils')).toEqual([1])
  })

  // Main reads whole chunks, so the last one can reach past the range asked for.
  it('keeps the addresses of its range alone', async () => {
    const { data } = await load()

    start('holding_registers', [5, 8])
    find([4, 5, 8, 9])

    expect(addresses(data(), 'holding_registers')).toEqual([5, 8])
  })

  it('that was cleared does not come back with the rows it had waiting', async () => {
    const { data } = await load()
    start('holding_registers', [0, 99])
    find([3])
    fireEvent('register_data', [getDummyRegisterData(4)])

    data().clearScanGroup('holding_registers')
    vi.advanceTimersByTime(SCAN_FLUSH_MS)

    expect(data().scanGroups.holding_registers).toBeUndefined()
  })
})

describe('a scan group', () => {
  const scanned = async (): Promise<Awaited<ReturnType<typeof load>>> => {
    const loaded = await load()
    start('coils', [0, 9])
    find([1])
    start('holding_registers', [0, 99])
    find([3, 4])
    return loaded
  }

  it('goes on Clear, and the one of another type stays', async () => {
    const { data } = await scanned()

    data().clearScanGroup('holding_registers')

    expect(data().scanGroups.holding_registers).toBeUndefined()
    expect(addresses(data(), 'coils')).toEqual([1])
  })

  it.each<[string, (client: Client) => Promise<unknown>]>([
    ['another register type on screen', (client): Promise<unknown> => client.setType('coils')],
    [
      'an edit of the read groups',
      (client): Promise<unknown> =>
        client.setReadGroups({ ...emptyReadGroups(), holding_registers: [group('a', 7)] })
    ],
    [
      'a read of its type',
      async (): Promise<void> =>
        fireEvent('read_group_result', {
          groupId: 'a',
          type: 'holding_registers',
          status: { outcome: 'ok', attemptedAt: 1, durationMs: 1, consecutiveFailures: 0 },
          rows: [getDummyRegisterData(7)]
        })
    ],
    [
      'a disconnect',
      async (): Promise<void> => {
        const { useDataZustand } = await import('../data.zustand')
        useDataZustand.setState((state) => {
          state.clientState.connectState = 'connected'
        })
        const { disconnectClient } = await import('../clientConnection')
        expect(await disconnectClient()).toEqual({ outcome: 'requested' })
      }
    ]
  ])('stays over %s', async (_case, act) => {
    const { client, data } = await scanned()

    await act(client())

    expect(addresses(data(), 'holding_registers')).toEqual([3, 4])
    expect(addresses(data(), 'coils')).toEqual([1])
  })

  it.each<[string, (client: Client) => Promise<unknown>]>([
    ['another unit id', (client): Promise<unknown> => client.setUnitId('7')],
    [
      'another configuration',
      async (): Promise<void> => {
        const { currentConfiguration, writeClientConfiguration } = await import('../clientUndo')
        expect(await writeClientConfiguration({ ...currentConfiguration(), name: 'Another' })).toBe(
          'done'
        )
      }
    ]
  ])('goes with %s, for every type', async (_case, act) => {
    const { client, data } = await scanned()

    await act(client())

    expect(Object.values(data().scanGroups)).toEqual([undefined, undefined, undefined, undefined])
  })
})

describe('making read groups of a scan', () => {
  // The last two are too far from the first three for one read.
  const FOUND = [0, 1, 2, 10, 11, 400, 401]

  const scanned = async (held: ReadGroup[] = []): Promise<Awaited<ReturnType<typeof load>>> => {
    const loaded = await load()
    await loaded.client().setReadGroups({ ...emptyReadGroups(), holding_registers: held })
    start('holding_registers', [0, 999])
    find(FOUND)
    return loaded
  }

  it('adds them after the ones there are, and takes the scan group away', async () => {
    const { client, data } = await scanned([group('a', 7)])
    await client().setByteOrder('CDAB')
    await client().setAddressBase('1')

    expect(await client().convertScanGroup('holding_registers')).toBe(true)

    const [first, ...made] = client().readGroups.holding_registers
    expect(first?.id).toBe('a')
    const expected = groupsFromAddresses('holding_registers', FOUND, {
      byteOrder: 'CDAB',
      addressBase: '1',
      createId: () => ''
    })
    expect(expected).toHaveLength(2)
    expect(made.map(withoutId)).toEqual(expected)
    expect(new Set(made.map(({ id }) => id)).size).toBe(2)
    expect(data().scanGroups.holding_registers).toBeUndefined()
  })

  it('makes one group of addresses one read holds', async () => {
    const { client, data } = await load()
    start('holding_registers', [0, 99])
    find([0, 1, 2, 10, 11])

    await client().convertScanGroup('holding_registers')

    expect(client().readGroups.holding_registers).toMatchObject([
      { address: 0, length: 12, name: 'Holding Registers 0–11', byteOrder: 'ABCD' }
    ])
    expect(data().scanGroups.holding_registers).toBeUndefined()
  })

  it('makes them of the type that was scanned, whatever is on screen', async () => {
    const { client } = await load()
    start('coils', [0, 99])
    find([5, 6])

    await client().convertScanGroup('coils')

    expect(client().readGroups).toMatchObject({
      coils: [{ address: 5, length: 2 }],
      holding_registers: []
    })
    expect(client().readGroups.coils[0]).not.toHaveProperty('byteOrder')
  })

  it('keeps the scan group when main refuses the read groups', async () => {
    const { client, data } = await scanned()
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

    expect(await client().convertScanGroup('holding_registers')).toBe(false)

    expect(client().readGroups.holding_registers).toEqual([])
    expect(addresses(data(), 'holding_registers')).toEqual(FOUND)
  })

  it('keeps the scan group when the type cannot hold that many', async () => {
    const full = Array.from({ length: MAX_READ_GROUPS_PER_TYPE }, (_, i) => group(`g${i}`, i))
    const { client, data } = await scanned(full)

    expect(await client().convertScanGroup('holding_registers')).toBe(false)

    expect(client().readGroups.holding_registers).toEqual(full)
    expect(addresses(data(), 'holding_registers')).toEqual(FOUND)
    expect(enqueueSnackbar.mock.calls).toEqual([
      [{ message: 'One register type holds at most 256 read groups', variant: 'error' }]
    ])
  })

  it('keeps a scan group that found nothing, and sends nothing', async () => {
    const { client, data } = await load()
    start('holding_registers', [0, 99])
    const calls: ApiCall[] = []
    recordApiCalls(calls)

    expect(await client().convertScanGroup('holding_registers')).toBe(false)

    expect(addresses(data(), 'holding_registers')).toEqual([])
    expect(calls).toEqual([])
  })
})
