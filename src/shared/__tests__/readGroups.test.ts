import { describe, expect, it } from 'vitest'
import {
  connectionIndicatorState,
  type ConnectionHealth,
  dropUnreadableReadGroups,
  emptyReadGroups,
  groupAddressInfos,
  groupsFromAddresses,
  groupsFromMapping,
  groupsFromToolbarRange,
  MAX_READ_BITS,
  MAX_READ_GROUPS_PER_TYPE,
  type ReadGroup,
  readGroupName,
  readGroupProblem,
  ReadGroupsSchema,
  type ReadGroupStatus,
  type RegisterMapObject,
  type RegisterType,
  tallyReadGroups,
  visibleReadGroupAt
} from '@shared'

const counter = (): (() => string) => {
  let next = 0
  return () => `id-${next++}`
}

const coilGroup = (changes: Partial<ReadGroup> = {}): ReadGroup => ({
  id: 'coil',
  name: 'Coils',
  address: 0,
  length: 10,
  ...changes
})

const holdingGroup = (changes: Partial<ReadGroup> = {}): ReadGroup => ({
  id: 'holding',
  name: 'Holding',
  address: 0,
  length: 10,
  byteOrder: 'ABCD',
  ...changes
})

const rangesOf = (groups: readonly ReadGroup[]): [number, number][] =>
  groups.map(({ address, length }) => [address, length])

describe('readGroupName', () => {
  it.each<[RegisterType, number, number, '0' | '1', string]>([
    ['coils', 5, 2, '0', 'Coils 5–6'],
    ['coils', 5, 2, '1', 'Coils 6–7'],
    ['coils', 5, 1, '0', 'Coils 5'],
    ['discrete_inputs', 0, 8, '0', 'Discrete Inputs 0–7'],
    ['input_registers', 100, 50, '0', 'Input Registers 100–149'],
    ['holding_registers', 0, 1, '1', 'Holding Registers 1']
  ])('names %s from %i, %i long, at base %s', (type, address, length, addressBase, expected) => {
    expect(readGroupName(type, address, length, addressBase)).toBe(expected)
  })
})

describe('readGroupProblem', () => {
  it.each<[string, RegisterType, number, number, RegExp]>([
    ['more registers than one read carries', 'holding_registers', 0, 126, /at most 125/],
    ['more input registers than one read carries', 'input_registers', 0, 126, /at most 125/],
    ['more bits than one read carries', 'coils', 0, 2001, /at most 2000/],
    ['a range past the last address', 'coils', 65535, 2, /past the last/],
    ['a length of 0', 'coils', 0, 0, /at least 1/],
    ['a length that is not a whole number', 'coils', 0, 1.5, /whole number/],
    ['an address that is not a number', 'coils', NaN, 1, /address/i],
    ['an address past the range', 'coils', 65536, 1, /address/i]
  ])('names %s', (_name, type, address, length, expected) => {
    expect(readGroupProblem(type, address, length)).toMatch(expected)
  })

  it.each<[RegisterType, number, number]>([
    ['holding_registers', 0, 125],
    ['input_registers', 65411, 125],
    ['coils', 65535, 1],
    ['discrete_inputs', 0, 2000]
  ])('finds nothing wrong with %s from %i, %i long', (type, address, length) => {
    expect(readGroupProblem(type, address, length)).toBeUndefined()
  })
})

describe('ReadGroupsSchema', () => {
  const accepts = (groups: unknown): boolean => ReadGroupsSchema.safeParse(groups).success
  const coils = (length: number): ReadGroup[] =>
    Array.from({ length }, (_, index) => coilGroup({ id: `coil-${index}` }))

  it('takes groups of every type', () => {
    expect(
      accepts({
        coils: [coilGroup({ hidden: true })],
        discrete_inputs: [coilGroup({ id: 'discrete' })],
        input_registers: [holdingGroup({ id: 'input' })],
        holding_registers: [holdingGroup()]
      })
    ).toBe(true)
  })

  it('refuses an id used twice, within a type and across two', () => {
    expect(accepts({ ...emptyReadGroups(), coils: [coilGroup(), coilGroup()] })).toBe(false)
    expect(
      accepts({
        ...emptyReadGroups(),
        coils: [coilGroup({ id: 'same' })],
        holding_registers: [holdingGroup({ id: 'same' })]
      })
    ).toBe(false)
  })

  it('refuses a byte order on a bit group, and a register group without one', () => {
    expect(accepts({ ...emptyReadGroups(), coils: [coilGroup({ byteOrder: 'ABCD' })] })).toBe(false)
    expect(
      accepts({ ...emptyReadGroups(), holding_registers: [holdingGroup({ byteOrder: undefined })] })
    ).toBe(false)
  })

  it('refuses a range one read cannot ask for', () => {
    expect(
      accepts({ ...emptyReadGroups(), holding_registers: [holdingGroup({ length: 126 })] })
    ).toBe(false)
    expect(
      accepts({ ...emptyReadGroups(), coils: [coilGroup({ address: 65535, length: 2 })] })
    ).toBe(false)
  })

  it('takes the most groups a type may hold and refuses one more', () => {
    expect(accepts({ ...emptyReadGroups(), coils: coils(MAX_READ_GROUPS_PER_TYPE) })).toBe(true)
    expect(accepts({ ...emptyReadGroups(), coils: coils(MAX_READ_GROUPS_PER_TYPE + 1) })).toBe(
      false
    )
  })
})

describe('groupsFromToolbarRange', () => {
  const range = {
    type: 'holding_registers' as RegisterType,
    address: 10,
    length: 20,
    littleEndian: true,
    byteSwap: false,
    addressBase: '0' as const
  }

  it('makes one group of its type, in the byte order the client had', () => {
    expect(groupsFromToolbarRange(range, counter())).toEqual({
      ...emptyReadGroups(),
      holding_registers: [
        {
          id: 'id-0',
          name: 'Holding Registers 10–29',
          address: 10,
          length: 20,
          byteOrder: 'CDAB'
        }
      ]
    })
  })

  it('gives a bit group no byte order, and stops it at the last address', () => {
    const { coils } = groupsFromToolbarRange(
      { ...range, type: 'coils', address: 65500, length: 2000 },
      counter()
    )

    expect(rangesOf(coils)).toEqual([[65500, 36]])
    expect(coils[0]).not.toHaveProperty('byteOrder')
  })

  it('stops a register group at what one read carries', () => {
    const groups = groupsFromToolbarRange({ ...range, address: 0, length: 2000 }, counter())

    expect(rangesOf(groups.holding_registers)).toEqual([[0, 125]])
  })

  it('makes no group from a length of 0', () => {
    expect(groupsFromToolbarRange({ ...range, length: 0 }, counter())).toEqual(emptyReadGroups())
  })
})

describe('grouping points', () => {
  const options = { byteOrder: 'BADC' as const, addressBase: '0' as const }

  it('cuts a register mapping where groupAddressInfos does', () => {
    const mapping: RegisterMapObject = {
      0: { dataType: 'int16' },
      1: { dataType: 'float', groupEnd: true },
      3: { dataType: 'uint16' },
      50: { dataType: 'none', comment: 'nothing to read' },
      60: { comment: 'no data type' },
      90: { dataType: 'double' },
      200: { dataType: 'utf8', length: 10 }
    }
    const groups = groupsFromMapping('holding_registers', mapping, {
      ...options,
      createId: counter()
    })

    expect(rangesOf(groups)).toEqual([
      [0, 3],
      [3, 91],
      [200, 10]
    ])
    expect(rangesOf(groups)).toEqual(groupAddressInfos(mapping))
    expect(groups[0]).toEqual({
      id: 'id-0',
      name: 'Holding Registers 0–2',
      address: 0,
      length: 3,
      byteOrder: 'BADC'
    })
  })

  it('stops a group at the last address, so the schema takes it with the rest', () => {
    const groups = groupsFromMapping(
      'holding_registers',
      { 0: { dataType: 'int16' }, 65534: { dataType: 'int64' } },
      { ...options, createId: counter() }
    )

    expect(rangesOf(groups)).toEqual([
      [0, 1],
      [65534, 2]
    ])
    expect(
      ReadGroupsSchema.safeParse({ ...emptyReadGroups(), holding_registers: groups }).success
    ).toBe(true)
  })

  it('takes a commented coil as a point, and neighbours as one group', () => {
    const groups = groupsFromMapping(
      'coils',
      {
        5: { comment: 'pump' },
        6: { comment: 'valve' },
        7: { comment: '  ' },
        8: { dataType: 'uint16' }
      },
      { ...options, createId: counter() }
    )

    expect(groups).toEqual([{ id: 'id-0', name: 'Coils 5–6', address: 5, length: 2 }])
  })

  it('takes addresses in any order and more than once', () => {
    const groups = groupsFromAddresses('input_registers', [300, 11, 10, 10], {
      ...options,
      createId: counter()
    })

    expect(rangesOf(groups)).toEqual([
      [10, 2],
      [300, 1]
    ])
  })

  it('fills a bit group to what one bit read carries', () => {
    const groups = groupsFromAddresses('coils', [0, MAX_READ_BITS - 1, MAX_READ_BITS], {
      ...options,
      createId: counter()
    })

    expect(rangesOf(groups)).toEqual([
      [0, MAX_READ_BITS],
      [MAX_READ_BITS, 1]
    ])
  })
})

describe('dropUnreadableReadGroups', () => {
  it('drops the groups that cannot be read and keeps the ones beside them', () => {
    const kept = coilGroup({ id: 'kept', hidden: true })
    const keptHolding = holdingGroup({ id: 'kept-holding', byteOrder: 'DCBA' })

    expect(
      dropUnreadableReadGroups({
        coils: [
          coilGroup({ id: 'no-length', length: 0 }),
          coilGroup({ id: 'too-long', length: 2001 }),
          coilGroup({ id: 'past-the-end', address: 65535, length: 2 }),
          coilGroup({ id: 'byte-order', byteOrder: 'ABCD' }),
          kept,
          coilGroup({ id: 'kept', address: 50 }),
          'not a group'
        ],
        discrete_inputs: 'not a list',
        holding_registers: [
          holdingGroup({ id: 'no-byte-order', byteOrder: undefined }),
          keptHolding
        ]
      })
    ).toEqual({ ...emptyReadGroups(), coils: [kept], holding_registers: [keptHolding] })
  })

  it('keeps one of two groups that share an id across types', () => {
    const holding = holdingGroup({ id: 'same' })

    expect(
      dropUnreadableReadGroups({
        coils: [coilGroup({ id: 'same' })],
        holding_registers: [holding]
      })
    ).toEqual({ ...emptyReadGroups(), holding_registers: [holding] })
  })

  it('keeps the first groups of a type holding too many', () => {
    const coils = Array.from({ length: MAX_READ_GROUPS_PER_TYPE + 1 }, (_, index) =>
      coilGroup({ id: `coil-${index}` })
    )

    expect(dropUnreadableReadGroups({ coils }).coils).toEqual(
      coils.slice(0, MAX_READ_GROUPS_PER_TYPE)
    )
  })

  it.each([undefined, null, 'nope', 5, []])('answers no groups for %j', (groups) => {
    expect(dropUnreadableReadGroups(groups)).toEqual(emptyReadGroups())
  })
})

describe('tallyReadGroups', () => {
  const status = (outcome: ReadGroupStatus['outcome']): ReadGroupStatus => ({
    outcome,
    attemptedAt: 0,
    durationMs: 1,
    consecutiveFailures: outcome === 'ok' ? 0 : 1
  })

  it('counts an error as an exception, a hidden group, and one never read', () => {
    const ids = ['ok', 'exception', 'error', 'timeout', 'hidden', 'unread']
    const groups = ids.map((id) => coilGroup({ id, hidden: id === 'hidden' }))

    expect(
      tallyReadGroups(groups, {
        ok: status('ok'),
        exception: status('exception'),
        error: status('error'),
        timeout: status('timeout'),
        hidden: status('timeout'),
        'another group': status('ok')
      })
    ).toEqual({ ok: 1, exception: 2, timeout: 2, unread: 1 })
  })
})

describe('connectionIndicatorState', () => {
  const answered: ConnectionHealth = { lastResponseAt: 1000, reconnectAttempt: 0 }
  const input: Parameters<typeof connectionIndicatorState>[0] = {
    protocol: 'ModbusTcp',
    connectState: 'connected',
    health: answered,
    now: 2000,
    staleAfterMs: 10_000
  }

  it.each<[string, Partial<typeof input>, ReturnType<typeof connectionIndicatorState>]>([
    ['RTU', { protocol: 'ModbusRtu' }, 'hidden'],
    ['RTU over TCP', { protocol: 'ModbusRtuOverTcp' }, 'connected'],
    ['an answer just inside the threshold', { now: 10_999 }, 'connected'],
    ['an answer exactly the threshold ago', { now: 11_000 }, 'stale'],
    [
      'a connection nothing has answered on yet',
      { now: 99_000, health: { lastResponseAt: undefined, reconnectAttempt: 0 } },
      'connected'
    ],
    [
      'a lost connection being retried',
      { connectState: 'disconnected', health: { ...answered, reconnectAttempt: 2 } },
      'reconnecting'
    ],
    [
      'a retry under way',
      { connectState: 'connecting', health: { ...answered, reconnectAttempt: 1 } },
      'reconnecting'
    ],
    [
      'a connection back before the attempts are reset',
      { health: { ...answered, reconnectAttempt: 1 } },
      'connected'
    ],
    ['a first connect', { connectState: 'connecting' }, 'disconnected'],
    ['no connection', { connectState: 'disconnected' }, 'disconnected']
  ])('answers for %s', (_name, changes, expected) => {
    expect(connectionIndicatorState({ ...input, ...changes })).toBe(expected)
  })
})

describe('visibleReadGroupAt', () => {
  const group = (id: string, address: number, hidden = false): ReadGroup => ({
    id,
    name: id,
    address,
    length: 2,
    hidden
  })
  const groups = [group('hidden', 10, true), group('a', 10), group('b', 11)]

  it.each([
    [9, undefined],
    [10, 'a'],
    [11, 'a'],
    [12, 'b'],
    [13, undefined]
  ])('answers for address %i the first visible group that holds it', (address, id) => {
    expect(visibleReadGroupAt(groups, address)?.id).toBe(id)
  })
})
