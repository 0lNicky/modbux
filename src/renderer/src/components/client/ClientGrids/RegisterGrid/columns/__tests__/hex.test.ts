// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyReadGroups, getDummyRegisterData, type RegisterMapObject } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'
import type { GridPointRow } from '../../gridRows'

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { hexColumn } = await import('../hex')

const registers = ['3f80', '0000', '4142', '4344', '00ff']

/** What the Hex cell holds at an address of the group, which starts at 10. */
const shownHex = (
  address: number,
  registerMap: RegisterMapObject,
  change: Partial<GridPointRow> = {}
): unknown => {
  const column = hexColumn(registerMap)
  const { valueGetter } = column
  if (!valueGetter) throw new Error('the hex column has no valueGetter')
  const row: GridPointRow = {
    kind: 'point',
    id: `a:${address}`,
    groupId: 'a',
    address,
    byteOrder: 'ABCD',
    data: useDataZustand.getState().groupRows.a?.find(({ id }) => id === address),
    ...change
  }
  return valueGetter(undefined as never, row, column, undefined as never)
}

beforeEach(() => {
  // The renderer has no `Buffer`, and Vitest runs where there is one.
  vi.stubGlobal('Buffer', undefined)
  useClientZustand.setState((state) => ({
    registerConfig: { ...state.registerConfig, type: 'holding_registers' },
    readGroups: {
      ...emptyReadGroups(),
      holding_registers: [{ id: 'a', name: 'a', address: 10, length: 5, byteOrder: 'CDAB' }]
    }
  }))
  useDataZustand.setState({
    groupRows: {
      a: registers.map((hex, index) => ({ ...getDummyRegisterData(10 + index), hex }))
    }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the hex of a point', () => {
  it.each<[string, number, RegisterMapObject, string]>([
    ['one register for an address with no type', 10, {}, '3F80'],
    ['one for a 16 bit type', 14, { 14: { dataType: 'uint16' } }, '00FF'],
    ['two for a 32 bit type, as they came in', 10, { 10: { dataType: 'float' } }, '3F80 0000'],
    ['four for a 64 bit type', 10, { 10: { dataType: 'double' } }, '3F80 0000 4142 4344'],
    ['those the group has of a value it cuts short', 14, { 14: { dataType: 'int32' } }, '00FF'],
    [
      'those of a string up to the next point',
      12,
      { 12: { dataType: 'utf8' }, 14: { dataType: 'uint16' } },
      '4142 4344'
    ],
    ['those the mapping gives a string', 12, { 12: { dataType: 'utf8', length: 1 } }, '4142']
  ])('is %s', (_case, address, registerMap, expected) => {
    expect(shownHex(address, registerMap)).toBe(expected)
  })

  it('is nothing for a row with no data, whatever the store holds', () => {
    expect(shownHex(10, { 10: { dataType: 'float' } }, { data: undefined })).toBeUndefined()
  })

  // A scan leaves out every register that reads zero, so the ones after it are
  // not known to be its neighbours.
  it('is its own register for a row a scan found', () => {
    const data = { ...getDummyRegisterData(10), hex: '3f80', isScanned: true }

    expect(shownHex(10, { 10: { dataType: 'float' } }, { groupId: 'scan', data })).toBe('3F80')
  })
})
