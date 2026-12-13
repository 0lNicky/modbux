// @vitest-environment happy-dom
//
// The edits a user makes to the read groups. Each one reaches main before the
// store holds it, is one step to undo, and leaves everything as it was when it
// is refused.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  emptyReadGroups,
  emptyRegisterMapping,
  getDummyRegisterData,
  MAX_READ_GROUPS_PER_TYPE,
  type ReadGroup,
  type ReadGroupResult,
  type ReadGroups,
  type ReadGroupStatus,
  type RegisterMapObject
} from '@shared'
import { ApiCall, fireEvent, recordApiCalls, stubRenderer } from './stubRenderer'

const { enqueueSnackbar } = vi.hoisted(() => ({ enqueueSnackbar: vi.fn() }))
vi.mock('notistack', () => ({ enqueueSnackbar }))

const calls: ApiCall[] = []

/** Main answers `undefined` on one channel from here on, as it does for a payload it refuses. */
const refuse = (method: string): void => {
  const underneath = window.api as unknown as Record<string, unknown>
  window.api = new Proxy(
    {},
    {
      get: (_target, name: string): unknown =>
        name === method ? (): Promise<undefined> => Promise.resolve(undefined) : underneath[name]
    }
  ) as never
}

const holding = (id: string, address: number, rest: Partial<ReadGroup> = {}): ReadGroup => ({
  id,
  name: id,
  address,
  length: 2,
  byteOrder: 'ABCD',
  ...rest
})

const groups = (...holding_registers: ReadGroup[]): ReadGroups => ({
  ...emptyReadGroups(),
  holding_registers
})

const result = (group: ReadGroup, outcome: ReadGroupStatus['outcome']): ReadGroupResult => ({
  groupId: group.id,
  type: 'holding_registers',
  status: { outcome, attemptedAt: 1, durationMs: 1, consecutiveFailures: 0 },
  rows: outcome === 'ok' ? [getDummyRegisterData(group.address)] : []
})

/** One 16 bit point every 200 addresses, which no read can take two of. */
const apart = (count: number): RegisterMapObject =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [index * 200, { dataType: 'int16' as const }])
  )

const good = holding('good', 0)
const failed = holding('failed', 10)
const hidden = holding('hidden', 20, { hidden: true })
const start = groups(good, failed, hidden)

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  calls.length = 0
  enqueueSnackbar.mockClear()
  stubRenderer()
  recordApiCalls(calls)
})

// A mapping edit sends after a debounce, which would fire after happy-dom is gone.
afterEach(async () => {
  const { flushRegisterMappingToMain, useClientZustand } = await import('../client.zustand')
  await flushRegisterMappingToMain(useClientZustand.getState().registerMapping)
})

const load = async (
  readGroups: ReadGroups = emptyReadGroups()
): Promise<{
  client: () => ReturnType<typeof import('../client.zustand').useClientZustand.getState>
  data: () => ReturnType<typeof import('../data.zustand').useDataZustand.getState>
  undo: () => ReturnType<typeof import('../undo.zustand').useUndoZustand.getState>
  clientUndo: typeof import('../clientUndo')
  file: typeof import('../clientConfigFile')
}> => {
  const { useClientZustand } = await import('../client.zustand')
  const { useDataZustand } = await import('../data.zustand')
  const { useUndoZustand } = await import('../undo.zustand')
  await useClientZustand.getState().setReadGroups(readGroups)
  calls.length = 0
  return {
    client: () => useClientZustand.getState(),
    data: () => useDataZustand.getState(),
    undo: () => useUndoZustand.getState(),
    clientUndo: await import('../clientUndo'),
    file: await import('../clientConfigFile')
  }
}

/** The three groups above, the first two read, over a mapping with one point. */
const loadRead = async (): ReturnType<typeof load> => {
  const loaded = await load(start)
  await loaded.client().replaceRegisterMapping({
    ...emptyRegisterMapping(),
    holding_registers: { 50: { dataType: 'float' } }
  })
  fireEvent('read_group_result', result(good, 'ok'))
  fireEvent('read_group_result', result(failed, 'timeout'))
  calls.length = 0
  return loaded
}

const sentGroups = (): unknown[] =>
  calls.filter(({ method }) => method === 'setReadGroups').map(({ payload }) => payload)

type Client = ReturnType<Awaited<ReturnType<typeof load>>['client']>

/** Every operation, as a call that changes the groups `loadRead` leaves. */
const OPERATIONS: [string, (client: Client) => Promise<boolean>][] = [
  [
    'addReadGroup',
    (client): Promise<boolean> =>
      client.addReadGroup('holding_registers', { name: '', address: 30, length: 1 })
  ],
  [
    'updateReadGroup',
    (client): Promise<boolean> => client.updateReadGroup('holding_registers', 'good', { length: 5 })
  ],
  [
    'removeReadGroup',
    (client): Promise<boolean> => client.removeReadGroup('holding_registers', 'good')
  ],
  [
    'setReadGroupHidden',
    (client): Promise<boolean> => client.setReadGroupHidden('holding_registers', 'good', true)
  ],
  [
    'hideFailedReadGroups',
    (client): Promise<boolean> => client.hideFailedReadGroups('holding_registers')
  ],
  [
    'showAllReadGroups',
    (client): Promise<boolean> => client.showAllReadGroups('holding_registers')
  ],
  [
    'replaceReadGroups',
    (client): Promise<boolean> =>
      client.replaceReadGroups('holding_registers', [holding('new', 70)], 'replace')
  ],
  [
    'autoGroupFromMapping',
    (client): Promise<boolean> => client.autoGroupFromMapping('holding_registers', 'replace')
  ]
]

describe.each(OPERATIONS)('%s', (_name, run) => {
  it('sends main what the store then holds', async () => {
    const { client } = await loadRead()

    expect(await run(client())).toBe(true)

    expect(client().readGroups).not.toEqual(start)
    expect(sentGroups()).toEqual([client().readGroups])
  })

  it('answers false and changes nothing when main refuses', async () => {
    const { client, undo } = await loadRead()
    refuse('setReadGroups')

    expect(await run(client())).toBe(false)

    expect(client().readGroups).toEqual(start)
    expect(undo().client.past).toEqual([])
  })

  it('is one step, and undo puts the groups back in the store and in main', async () => {
    const { client, undo, clientUndo } = await loadRead()
    await run(client())
    const after = client().readGroups
    expect(undo().client.past).toHaveLength(1)

    expect(await clientUndo.undoClient()).toBe('done')
    expect(client().readGroups).toEqual(start)
    expect(sentGroups().at(-1)).toEqual(start)

    expect(await clientUndo.redoClient()).toBe('done')
    expect(client().readGroups).toEqual(after)
    expect(sentGroups().at(-1)).toEqual(after)
  })

  it('leaves the groups of the other types alone', async () => {
    const { client } = await loadRead()
    const coils = [{ id: 'coil', name: 'coil', address: 0, length: 8 }]
    await client().setReadGroups({ ...start, coils })

    await run(client())

    expect(client().readGroups).toMatchObject({ coils, input_registers: [], discrete_inputs: [] })
  })
})

describe('two edits in a row', () => {
  it('are two steps, also when they are of one group', async () => {
    const { client, undo } = await loadRead()

    await client().updateReadGroup('holding_registers', 'good', { length: 5 })
    await client().updateReadGroup('holding_registers', 'good', { length: 6 })

    expect(undo().client.past).toHaveLength(2)
  })

  it('are refused an undo main refuses, and the step stays', async () => {
    const { client, undo, clientUndo } = await loadRead()
    await client().removeReadGroup('holding_registers', 'good')
    refuse('setReadGroups')

    expect(await clientUndo.undoClient()).toBe('refused')

    expect(client().readGroups).toEqual(groups(failed, hidden))
    expect(undo().client.past).toHaveLength(1)
  })
})

describe('an edit that leaves the groups as they are', () => {
  it.each<[string, (client: Client) => Promise<boolean>]>([
    [
      'the name a group has',
      (client): Promise<boolean> =>
        client.updateReadGroup('holding_registers', 'good', { name: 'good' })
    ],
    [
      'showing a group that shows',
      (client): Promise<boolean> => client.setReadGroupHidden('holding_registers', 'good', false)
    ],
    [
      'hiding failures where there are none',
      (client): Promise<boolean> => client.hideFailedReadGroups('coils')
    ],
    [
      'showing all where none is hidden',
      (client): Promise<boolean> => client.showAllReadGroups('coils')
    ]
  ])('%s: answers true, sends nothing and records no step', async (_case, run) => {
    const { client, undo } = await loadRead()

    expect(await run(client())).toBe(true)

    expect(sentGroups()).toEqual([])
    expect(undo().client.past).toEqual([])
  })
})

describe('a group that is not there', () => {
  it.each<[string, (client: Client) => Promise<boolean>]>([
    [
      'updating',
      (client): Promise<boolean> =>
        client.updateReadGroup('holding_registers', 'gone', { length: 5 })
    ],
    ['removing', (client): Promise<boolean> => client.removeReadGroup('holding_registers', 'gone')],
    [
      'hiding',
      (client): Promise<boolean> => client.setReadGroupHidden('holding_registers', 'gone', true)
    ],
    [
      'removing under another type',
      (client): Promise<boolean> => client.removeReadGroup('coils', 'good')
    ]
  ])('%s it answers false and sends nothing', async (_case, run) => {
    const { client } = await loadRead()

    expect(await run(client())).toBe(false)

    expect(sentGroups()).toEqual([])
    expect(client().readGroups).toEqual(start)
  })
})

describe('adding a group', () => {
  it('names a coil group after its range, and gives it no byte order', async () => {
    const { client } = await load()

    await client().addReadGroup('coils', { name: '', address: 5, length: 2 })

    expect(client().readGroups.coils).toEqual([
      { id: expect.any(String), name: 'Coils 5–6', address: 5, length: 2 }
    ])
    expect(sentGroups()).toEqual([client().readGroups])
  })

  it('counts the name in the address base on screen', async () => {
    const { client } = await load()
    await client().setAddressBase('1')

    await client().addReadGroup('coils', { name: '  ', address: 5, length: 2 })

    expect(client().readGroups.coils[0]).toMatchObject({ name: 'Coils 6–7', address: 5 })
  })

  it('keeps the name it was given', async () => {
    const { client } = await load()

    await client().addReadGroup('coils', { name: 'Valves', address: 5, length: 2 })

    expect(client().readGroups.coils[0]?.name).toBe('Valves')
  })

  it('drops a byte order given to a coil group, which has none', async () => {
    const { client } = await load()
    const draft = { name: '', address: 5, length: 2, byteOrder: 'CDAB' as const }

    expect(await client().addReadGroup('coils', draft)).toBe(true)

    expect(client().readGroups.coils[0]).not.toHaveProperty('byteOrder')
  })

  it('takes the default byte order for a register group that names none', async () => {
    const { client } = await load()
    await client().setByteOrder('CDAB')

    await client().addReadGroup('holding_registers', { name: '', address: 0, length: 2 })
    await client().addReadGroup('holding_registers', {
      name: '',
      address: 0,
      length: 2,
      byteOrder: 'BADC'
    })

    expect(client().readGroups.holding_registers.map(({ byteOrder }) => byteOrder)).toEqual([
      'CDAB',
      'BADC'
    ])
  })

  it('goes after the groups there are, under an id of its own', async () => {
    const { client } = await load(start)

    await client().addReadGroup('holding_registers', { name: 'x', address: 0, length: 2 })
    await client().addReadGroup('holding_registers', { name: 'y', address: 0, length: 2 })

    const held = client().readGroups.holding_registers
    expect(held.slice(0, 3)).toEqual(start.holding_registers)
    expect(new Set(held.map(({ id }) => id)).size).toBe(5)
  })
})

describe('what an edit leaves of the status and the rows', () => {
  it.each<[string, (client: Client) => Promise<boolean>]>([
    [
      'a new length',
      (client): Promise<boolean> =>
        client.updateReadGroup('holding_registers', 'good', { length: 5 })
    ],
    ['a removal', (client): Promise<boolean> => client.removeReadGroup('holding_registers', 'good')]
  ])('%s drops those of that group alone', async (_case, run) => {
    const { client, data } = await loadRead()

    await run(client())

    expect(Object.keys(data().groupStatuses)).toEqual(['failed'])
    expect(Object.keys(data().groupRows)).toEqual(['failed'])
  })

  it.each<[string, (client: Client) => Promise<boolean>]>([
    [
      'a new name',
      (client): Promise<boolean> =>
        client.updateReadGroup('holding_registers', 'good', { name: 'Meter' })
    ],
    [
      'hiding',
      (client): Promise<boolean> => client.setReadGroupHidden('holding_registers', 'good', true)
    ]
  ])('%s keeps them', async (_case, run) => {
    const { client, data } = await loadRead()

    await run(client())

    expect(Object.keys(data().groupStatuses)).toEqual(['good', 'failed'])
    expect(Object.keys(data().groupRows)).toEqual(['good', 'failed'])
  })
})

describe('hiding the failed groups and showing all', () => {
  it('hides an exception, a timeout and an error, and neither an ok nor an unread group', async () => {
    const named = (['ok', 'exception', 'timeout', 'error'] as const).map((outcome, index) => ({
      outcome,
      group: holding(outcome, index * 10)
    }))
    const unread = holding('unread', 90)
    const { client } = await load(groups(...named.map(({ group }) => group), unread))
    for (const { group, outcome } of named) {
      fireEvent('read_group_result', result(group, outcome))
    }
    const hiddenIds = (): string[] =>
      client()
        .readGroups.holding_registers.filter((group) => group.hidden)
        .map(({ id }) => id)

    await client().hideFailedReadGroups('holding_registers')
    expect(hiddenIds()).toEqual(['exception', 'timeout', 'error'])

    await client().showAllReadGroups('holding_registers')
    expect(hiddenIds()).toEqual([])
  })
})

describe('grouping by the mapping', () => {
  const addresses = (client: Client): number[] =>
    client.readGroups.holding_registers.map(({ address }) => address)

  it('appends the new groups after the ones there are', async () => {
    const { client } = await loadRead()

    await client().autoGroupFromMapping('holding_registers', 'append')

    expect(addresses(client())).toEqual([0, 10, 20, 50])
  })

  it('replaces the groups there are, in the default byte order', async () => {
    const { client } = await loadRead()
    await client().setByteOrder('DCBA')

    await client().autoGroupFromMapping('holding_registers', 'replace')

    expect(client().readGroups.holding_registers).toEqual([
      {
        id: expect.any(String),
        name: 'Holding Registers 50–51',
        address: 50,
        length: 2,
        byteOrder: 'DCBA'
      }
    ])
  })
})

// Main's schema refuses the whole write over one group too many, and says only
// that the request was invalid.
describe('more groups than one type holds', () => {
  const full = groups(
    ...Array.from({ length: MAX_READ_GROUPS_PER_TYPE }, (_, index) => holding(`g${index}`, index))
  )

  it.each<[string, (client: Client) => Promise<boolean>]>([
    [
      'grouping by the mapping',
      (client): Promise<boolean> => client.autoGroupFromMapping('holding_registers', 'append')
    ],
    [
      'appending a group',
      (client): Promise<boolean> =>
        client.replaceReadGroups('holding_registers', [holding('one', 0)], 'append')
    ],
    [
      'adding a group',
      (client): Promise<boolean> =>
        client.addReadGroup('holding_registers', { name: '', address: 0, length: 1 })
    ]
  ])('%s is refused here, and the message names the limit', async (_case, run) => {
    const { client, undo } = await load(full)
    await client().replaceRegisterMapping({
      ...emptyRegisterMapping(),
      holding_registers: apart(1)
    })

    expect(await run(client())).toBe(false)

    expect(sentGroups()).toEqual([])
    expect(client().readGroups).toEqual(full)
    expect(undo().client.past).toEqual([])
    expect(enqueueSnackbar.mock.calls).toEqual([
      [{ message: 'One register type holds at most 256 read groups', variant: 'error' }]
    ])
  })

  it('a mapping that makes too many is refused when it replaces as well', async () => {
    const { client } = await load(start)
    await client().replaceRegisterMapping({
      ...emptyRegisterMapping(),
      holding_registers: apart(MAX_READ_GROUPS_PER_TYPE + 1)
    })

    expect(await client().autoGroupFromMapping('holding_registers', 'replace')).toBe(false)

    expect(client().readGroups).toEqual(start)
    expect(enqueueSnackbar).toHaveBeenCalledTimes(1)
  })

  it('exactly the limit is taken', async () => {
    const { client } = await load(groups(...full.holding_registers.slice(1)))

    expect(
      await client().replaceReadGroups('holding_registers', [holding('one', 0)], 'append')
    ).toBe(true)

    expect(client().readGroups.holding_registers).toHaveLength(MAX_READ_GROUPS_PER_TYPE)
    expect(enqueueSnackbar).not.toHaveBeenCalled()
  })
})

describe('opening a config file with read groups', () => {
  it('is undone to the groups there were before it', async () => {
    const { client, clientUndo, file } = await load(start)
    const saved = file.exportClientConfig()
    await client().replaceReadGroups('holding_registers', [holding('other', 70)], 'replace')

    expect(await file.importClientConfig(saved)).toMatchObject({ ok: true })
    expect(client().readGroups).toEqual(start)

    expect(await clientUndo.undoClient()).toBe('done')
    expect(client().readGroups).toEqual(groups(holding('other', 70)))
    expect(sentGroups().at(-1)).toEqual(groups(holding('other', 70)))
  })
})
