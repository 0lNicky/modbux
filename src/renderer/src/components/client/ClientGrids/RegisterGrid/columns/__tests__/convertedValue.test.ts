import { describe, it, expect, vi } from 'vitest'
import type { ReadGroup, RegisterData, RegisterMapObject } from '@shared'

// ─── Store stub ──────────────────────────────────────────────────────
// The column reads the read groups, and the real store subscribes to main on
// import.

const clientState = {
  registerConfig: { type: 'holding_registers' },
  readGroups: { holding_registers: [] as ReadGroup[], input_registers: [] as ReadGroup[] }
}

vi.mock('@renderer/context/client.zustand', () => ({
  useClientZustand: { getState: (): typeof clientState => clientState }
}))

const aGroup = (address: number, length: number): ReadGroup => ({
  id: `${address}`,
  name: '',
  address,
  length,
  byteOrder: 'ABCD'
})

import { convertedValueColumn } from '../convertedValue'
import type { GridPointRow } from '../../gridRows'

/** The grid row that shows `data` under the group of this id. */
const under = (groupId: string, data: RegisterData | undefined, address = 0): GridPointRow => ({
  kind: 'point',
  id: `${groupId}:${address}`,
  groupId,
  address,
  byteOrder: 'ABCD',
  data
})

/** A row carrying the utf8 the read buffer holds from this address onward. */
const rowAt = (address: number, utf8: string): RegisterData => ({
  id: address,
  buffer: Buffer.alloc(2),
  hex: '',
  words: {
    int16: 0,
    uint16: 0,
    int32: 0,
    uint32: 0,
    float: 0,
    unix: '',
    int64: BigInt(0),
    uint64: BigInt(0),
    double: 0,
    datetime: '',
    utf8: Buffer.from(utf8)
  },
  bit: false,
  isScanned: false
})

/** A row carrying one number, under every type that reads it as one. */
const numberRowAt = (address: number, value: number): RegisterData => ({
  ...rowAt(address, ''),
  words: {
    int16: value,
    uint16: value,
    int32: 0,
    uint32: 0,
    float: value,
    unix: '',
    int64: BigInt(0),
    uint64: BigInt(0),
    double: value,
    datetime: '',
    utf8: new Uint8Array()
  }
})

/**
 * What the value column shows, or a failure saying the column has no getter.
 *
 * The field is `value` and `RegisterData` has no such key, so the grid types the
 * first argument `never` and the getter reads the row instead. The api ref is
 * the same: the getter takes it and never touches it.
 */
const shownValue = (
  registerMap: RegisterMapObject,
  row: GridPointRow,
  showRaw = false
): unknown => {
  const column = convertedValueColumn(registerMap, showRaw)
  const { valueGetter } = column
  if (!valueGetter) throw new Error('the value column has no valueGetter')

  return valueGetter(undefined as never, row, column, undefined as never)
}

// The conversion itself is `engineeringValue`, tested in
// `src/shared/__tests__/engineeringValue.test.ts`. What is left here is what
// the column adds: the group it finds for the row, and the raw flag
// it passes on.
describe('what the value column hands the conversion', () => {
  // The group is [address, address + length), so four registers hold eight
  // characters and the ninth belongs to whatever was read after them.
  it('cuts a string to the group the row is in, not to another that holds it', () => {
    clientState.readGroups.holding_registers = [
      { ...aGroup(0, 2), id: 'short' },
      { ...aGroup(0, 4), id: 'long' }
    ]
    const map = { 0: { dataType: 'utf8' as const } }
    const data = rowAt(0, 'ABCDEFGHIJKL')

    expect(shownValue(map, under('short', data))).toBe('ABCD')
    expect(shownValue(map, under('long', data))).toBe('ABCDEFGH')
  })

  it('shows nothing for a string of no group, which is a row a scan found', () => {
    clientState.readGroups.holding_registers = [aGroup(0, 4)]

    expect(
      shownValue({ 0: { dataType: 'utf8' } }, under('scan', rowAt(0, 'ABCDEFGHIJKL')))
    ).toBeUndefined()
  })

  it('shows nothing for a row with no data', () => {
    expect(shownValue({ 0: { dataType: 'uint16' } }, under('0', undefined))).toBeUndefined()
  })

  it('scales the word when the View menu does not ask for raw', () => {
    expect(
      shownValue({ 0: { dataType: 'uint16', scalingFactor: 0.1 } }, under('0', numberRowAt(0, 123)))
    ).toBe(12.3)
  })

  it('shows the word itself when the View menu asks for raw', () => {
    expect(
      shownValue(
        { 0: { dataType: 'uint16', scalingFactor: 0.1 } },
        under('0', numberRowAt(0, 123)),
        true
      )
    ).toBe(123)
  })
})
