import { describe, it, expect, vi } from 'vitest'
import {
  byteOrderFlags,
  convertRegisterData,
  type ReadGroup,
  type RegisterData,
  type RegisterMapObject,
  type RegisterType
} from '@shared'

// ─── Store stub ──────────────────────────────────────────────────────
// The column reads the read groups and what a scan found, and the real stores
// subscribe to main on import.

const clientState = {
  registerConfig: { type: 'holding_registers' },
  readGroups: { holding_registers: [] as ReadGroup[], input_registers: [] as ReadGroup[] }
}

vi.mock('@renderer/context/client.zustand', () => ({
  useClientZustand: { getState: (): typeof clientState => clientState }
}))

const dataState = {
  scanGroups: {} as Partial<Record<RegisterType, { rows: RegisterData[] }>>
}

vi.mock('@renderer/context/data.zustand', () => ({
  useDataZustand: { getState: (): typeof dataState => dataState }
}))

const aGroup = (address: number, length: number): ReadGroup => ({
  id: `${address}`,
  name: '',
  address,
  length,
  byteOrder: 'ABCD'
})

import { convertedValueColumn } from '../convertedValue'
import { SCAN_GROUP_ID, type GridPointRow } from '../../gridRows'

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

  it('shows nothing for a string of a group that is gone', () => {
    clientState.readGroups.holding_registers = [aGroup(0, 4)]

    expect(
      shownValue({ 0: { dataType: 'utf8' } }, under('gone', rowAt(0, 'ABCDEFGHIJKL')))
    ).toBeUndefined()
  })

  describe('of a row a scan found', () => {
    /** What a scan of `text`, read from address 10 on, shows at `address`. */
    const shownInScan = (
      text: string,
      address: number,
      registerMap: RegisterMapObject = { [address]: { dataType: 'utf8' } }
    ): unknown => {
      const read = { data: [], buffer: Buffer.from(text) }
      // A scan keeps no register that reads zero.
      const rows = convertRegisterData(read, 10, byteOrderFlags('ABCD'), true).filter(
        ({ hex }) => hex !== '0000'
      )
      dataState.scanGroups = { holding_registers: { rows } }
      const data = rows.find(({ id }) => id === address)
      if (!data) throw new Error(`the scan found nothing at ${address}`)
      return shownValue(registerMap, under(SCAN_GROUP_ID, data, address))
    }

    it('cuts a string to the run of registers it found', () => {
      expect(shownInScan('ABCDEF\0\0GHIJ', 10)).toBe('ABCDEF')
      expect(shownInScan('ABCDEF\0\0GHIJ', 14)).toBe('GHIJ')
    })

    it('shows the rest of the run from a register in the middle of it', () => {
      expect(shownInScan('ABCDEF\0\0GHIJ', 11)).toBe('CDEF')
    })

    it('still ends a string at the next typed register and at its own length', () => {
      expect(
        shownInScan('ABCDEF', 10, { 10: { dataType: 'utf8' }, 11: { dataType: 'uint16' } })
      ).toBe('AB')
      expect(shownInScan('ABCDEF', 10, { 10: { dataType: 'utf8', length: 2 } })).toBe('ABCD')
    })

    it('reads the scan of the type on screen', () => {
      const [row] = convertRegisterData(
        { data: [], buffer: Buffer.from('ABCD') },
        10,
        byteOrderFlags('ABCD'),
        true
      )
      dataState.scanGroups = { input_registers: { rows: row ? [row] : [] } }

      expect(
        shownValue({ 10: { dataType: 'utf8' } }, under(SCAN_GROUP_ID, row, 10))
      ).toBeUndefined()
    })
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
