import { describe, expect, it } from 'vitest'
import {
  getDummyRegisterData,
  type ReadGroup,
  type ReadGroupOutcome,
  type ReadGroupStatus,
  type RegisterData,
  type RegisterType
} from '@shared'
import { buildGridRows, type GridPointRow, type GridRow } from '../gridRows'

type Input = Parameters<typeof buildGridRows>[0]

const holding = (id: string, address: number, length: number): ReadGroup => ({
  id,
  name: id,
  address,
  length,
  byteOrder: 'ABCD'
})

const status = (outcome: ReadGroupOutcome): ReadGroupStatus => ({
  outcome,
  attemptedAt: 1,
  durationMs: 1,
  consecutiveFailures: outcome === 'ok' ? 0 : 1
})

const rowsOf = ({ address, length }: ReadGroup): RegisterData[] =>
  Array.from({ length }, (_, index) => getDummyRegisterData(address + index))

const build = (input: Partial<Input>): GridRow[] =>
  buildGridRows({
    type: 'holding_registers',
    groups: [],
    statuses: {},
    rowsByGroup: {},
    mapping: {},
    mappedPointsOnly: false,
    ...input
  })

const ids = (rows: GridRow[]): string[] => rows.map(({ id }) => id)

const pointsOf = (rows: GridRow[], groupId: string): GridPointRow[] =>
  rows.filter((row) => row.kind === 'point').filter((row) => row.groupId === groupId)

const a = holding('a', 0, 2)
const b = holding('b', 10, 2)

describe('the rows of the groups', () => {
  it('follow the order of the list, each group under its header', () => {
    const rows = build({ groups: [b, a] })

    expect(ids(rows)).toEqual(['header:b', 'b:10', 'b:11', 'header:a', 'a:0', 'a:1'])
    expect(rows[0]).toEqual({ kind: 'header', id: 'header:b', groupId: 'b' })
  })

  it('are left out for a hidden group', () => {
    expect(ids(build({ groups: [{ ...a, hidden: true }, b] }))).toEqual([
      'header:b',
      'b:10',
      'b:11'
    ])
  })

  it('appear under both groups that hold an address, each with its own values', () => {
    const first = holding('first', 4, 2)
    const second: ReadGroup = { ...holding('second', 5, 2), byteOrder: 'CDAB' }
    const [ofFirst, ofSecond] = [rowsOf(first), rowsOf(second)]

    const fives = build({
      groups: [first, second],
      statuses: { first: status('ok'), second: status('ok') },
      rowsByGroup: { first: ofFirst, second: ofSecond }
    })
      .filter((row) => row.kind === 'point')
      .filter(({ address }) => address === 5)

    expect(fives.map(({ id, byteOrder }) => [id, byteOrder])).toEqual([
      ['first:5', 'ABCD'],
      ['second:5', 'CDAB']
    ])
    expect(fives[0]?.data).toBe(ofFirst[1])
    expect(fives[1]?.data).toBe(ofSecond[0])
  })
})

describe('the values of a group', () => {
  it('are there for a group that was read, at the address each row names', () => {
    const rows = build({
      groups: [b],
      statuses: { b: status('ok') },
      rowsByGroup: { b: rowsOf(b) }
    })

    expect(pointsOf(rows, 'b').map(({ address, data }) => [address, data?.id])).toEqual([
      [10, 10],
      [11, 11]
    ])
  })

  // The rows of the read before are still in the store in each of these.
  it.each<[string, ReadGroupStatus | undefined]>([
    ['timed out', status('timeout')],
    ['got an exception', status('exception')],
    ['failed another way', status('error')],
    ['has no status', undefined]
  ])('are gone for a group that %s, and stay for the one beside it', (_case, second) => {
    const rows = build({
      groups: [a, b],
      statuses: { a: status('ok'), b: second },
      rowsByGroup: { a: rowsOf(a), b: rowsOf(b) }
    })

    expect(pointsOf(rows, 'a').map(({ data }) => data?.id)).toEqual([0, 1])
    expect(pointsOf(rows, 'b').map(({ address, data }) => [address, data])).toEqual([
      [10, undefined],
      [11, undefined]
    ])
  })

  // Main keeps the statuses over a reload of the window, and not the rows.
  it.each<[string, RegisterData[] | undefined]>([
    ['no rows', undefined],
    ['an empty list', []]
  ])('are empty for a group that is ok with %s', (_case, held) => {
    const rows = build({
      groups: [a],
      statuses: { a: status('ok') },
      rowsByGroup: { a: held }
    })

    expect(pointsOf(rows, 'a').map(({ address, data }) => [address, data])).toEqual([
      [0, undefined],
      [1, undefined]
    ])
  })

  it('are empty past the end of an answer that came back short', () => {
    const rows = build({
      groups: [a],
      statuses: { a: status('ok') },
      rowsByGroup: { a: rowsOf(a).slice(0, 1) }
    })

    expect(pointsOf(rows, 'a').map(({ data }) => data?.id)).toEqual([0, undefined])
  })
})

describe('mapped points only', () => {
  it('leaves the registers with a data type, a wide value on its first one alone', () => {
    const rows = build({
      groups: [holding('a', 0, 10)],
      mapping: {
        2: { dataType: 'float' },
        5: { dataType: 'none' },
        6: { comment: 'no data type' },
        20: { dataType: 'int16' }
      },
      mappedPointsOnly: true
    })

    expect(ids(rows)).toEqual(['header:a', 'a:2'])
  })

  it('leaves the bits with a comment', () => {
    const rows = build({
      type: 'coils',
      groups: [{ id: 'a', name: 'a', address: 0, length: 10 }],
      mapping: { 3: { comment: 'Pump' }, 4: { comment: '  ' }, 5: { dataType: 'int16' } },
      mappedPointsOnly: true
    })

    expect(ids(rows)).toEqual(['header:a', 'a:3'])
  })

  it('keeps the header of a group with no mapped point', () => {
    expect(ids(build({ groups: [a], mappedPointsOnly: true }))).toEqual(['header:a'])
  })
})

describe('what a scan found', () => {
  const scanOf = (type: RegisterType, ...addresses: number[]): Input['scanGroup'] => ({
    type,
    range: [0, 99],
    scannedAt: 1,
    rows: addresses.map(getDummyRegisterData)
  })

  it('comes before every read group, under a header of its own', () => {
    const scanGroup = scanOf('holding_registers', 7, 40)

    const rows = build({ groups: [a], scanGroup, scanByteOrder: 'CDAB' })

    expect(ids(rows)).toEqual(['header:scan', 'scan:7', 'scan:40', 'header:a', 'a:0', 'a:1'])
    expect(rows.slice(0, 2)).toEqual([
      { kind: 'header', id: 'header:scan', groupId: 'scan' },
      {
        kind: 'point',
        id: 'scan:7',
        groupId: 'scan',
        address: 7,
        byteOrder: 'CDAB',
        data: scanGroup?.rows[0]
      }
    ])
  })

  it('has a header when it found nothing', () => {
    expect(ids(build({ scanGroup: scanOf('holding_registers') }))).toEqual(['header:scan'])
  })

  // A scan is there to find the addresses nothing is mapped at.
  it('is all there with mapped points only', () => {
    const rows = build({ scanGroup: scanOf('holding_registers', 7), mappedPointsOnly: true })

    expect(ids(rows)).toEqual(['header:scan', 'scan:7'])
  })
})
