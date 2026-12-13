// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { act, render, renderHook } from '@testing-library/react'
import type { GridActionsColDef, GridColDef } from '@mui/x-data-grid/models'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  byteOrderFlags,
  convertRegisterData,
  emptyRegisterMapping,
  getDummyRegisterData,
  RegisterTypeSchema,
  type RegisterType
} from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'
import type { GridPointRow, GridRow } from '../../gridRows'

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useLayoutZustand } = await import('@renderer/context/layout.zustand')
const { defaultPersistedLayout } = await import('@renderer/context/layout.zustand.types')
const { CLIENT_COLUMNS } = await import('../clientColumns')
const { default: useRegisterGridColumns } = await import('..')

const show = (type: RegisterType, advancedMode = false): GridColDef<GridRow>[] => {
  useClientZustand.setState((state) => ({
    registerMapping: {
      ...emptyRegisterMapping(),
      holding_registers: { 5: { dataType: 'uint16', comment: 'Pump', scalingFactor: 0.1 } }
    },
    registerConfig: {
      ...state.registerConfig,
      type,
      advancedMode,
      show64BitValues: advancedMode,
      addressBase: '0'
    }
  }))
  return renderHook(() => useRegisterGridColumns()).result.current
}

const columnOf = (columns: GridColDef<GridRow>[], field: string): GridColDef<GridRow> => {
  const column = columns.find((candidate) => candidate.field === field)
  if (!column) throw new Error(`no column ${field}`)
  return column
}

const valueAt = (column: GridColDef<GridRow>, row: GridRow): unknown =>
  column.valueGetter?.(undefined as never, row, column, undefined as never)

/** The text of a cell, through the value getter and the renderer the grid uses. */
const textAt = (column: GridColDef<GridRow>, row: GridRow): string | null => {
  const value = valueAt(column, row)
  const cell = column.renderCell?.({ row, value, formattedValue: value ?? '' } as never)
  return render(<>{cell as ReactNode}</>).container.textContent
}

const header: GridRow = { kind: 'header', id: 'header:a', groupId: 'a' }
const unread: GridPointRow = {
  kind: 'point',
  id: 'a:5',
  groupId: 'a',
  address: 5,
  byteOrder: 'ABCD',
  data: undefined
}

beforeEach(() => {
  useLayoutZustand.setState(defaultPersistedLayout())
})

describe('a row of a group that has no good read', () => {
  it('has no value in any column that shows one', () => {
    const columns = show('holding_registers', true)
    const values = ['value', 'hex', ...columns.map(({ field }) => field).filter(isWord)]
    expect(values).toContain('word_double')

    for (const field of values) expect(textAt(columnOf(columns, field), unread)).toBe('')
    expect(columnOf(columns, 'bin').renderCell?.({ row: unread } as never)).toBeNull()
  })

  it('has an empty bit, and one that was read says FALSE', () => {
    const bit = columnOf(show('coils'), 'bit')

    expect(textAt(bit, unread)).toBe('')
    expect(textAt(bit, { ...unread, data: getDummyRegisterData(5) })).toBe('FALSE')
  })

  it('still has what the mapping says', () => {
    const columns = show('holding_registers')

    expect(valueAt(columnOf(columns, 'dataType'), unread)).toBe('uint16')
    expect(valueAt(columnOf(columns, 'scalingFactor'), unread)).toBe(0.1)
    expect(valueAt(columnOf(columns, 'comment'), unread)).toBe('Pump')
  })
})

describe('a row at the end of its group', () => {
  const FIELDS = [
    'word_int16',
    'word_uint16',
    'word_int32',
    'word_uint32',
    'word_float',
    'word_int64',
    'word_uint64',
    'word_double'
  ]

  /** What the row of address 5 shows where its group holds `length` zeros from there on. */
  const shownOver = (length: number, dataType: 'float' | 'double'): (string | null)[] => {
    const read = { data: Array(length).fill(0), buffer: Buffer.alloc(length * 2) }
    const [data] = convertRegisterData(read, 5, byteOrderFlags('ABCD'), false)
    show('holding_registers', true)
    useClientZustand.setState({
      registerMapping: { ...emptyRegisterMapping(), holding_registers: { 5: { dataType } } }
    })
    const columns = renderHook(() => useRegisterGridColumns()).result.current
    return ['value', ...FIELDS].map((field) =>
      textAt(columnOf(columns, field), { ...unread, data })
    )
  }

  it('shows its register, and no value that runs past the group', () => {
    expect(shownOver(1, 'float')).toEqual(['', '0', '0', '', '', '', '', '', ''])
    expect(shownOver(3, 'double')).toEqual(['', '0', '0', '0', '0', '0', '', '', ''])
  })

  it('shows a 0 the registers hold', () => {
    expect(shownOver(2, 'float')).toEqual(['0', '0', '0', '0', '0', '0', '', '', ''])
    expect(shownOver(4, 'double')).toEqual(Array(9).fill('0'))
  })
})

describe('the write column', () => {
  const actionsOf = (row: GridPointRow): unknown[] => {
    const column = columnOf(show('holding_registers'), 'actions') as GridActionsColDef<GridRow>
    return [...column.getActions({ row } as never)]
  }

  it('has a pencil on a row nobody read', () => {
    expect(actionsOf(unread)).toHaveLength(1)
  })

  it('has none on a row a scan found, read as it is', () => {
    const data = { ...getDummyRegisterData(5), isScanned: true }
    expect(actionsOf({ ...unread, id: 'scan:5', groupId: 'scan', data })).toEqual([])
  })
})

const isWord = (field: string): boolean => field.startsWith('word_')

describe('the address column', () => {
  it.each([
    ['0', 'Address (0-based)', 5],
    ['1', 'Address (1-based)', 6]
  ] as const)('counts from %s and says so', (addressBase, name, shown) => {
    show('holding_registers')
    useClientZustand.setState((state) => ({
      registerConfig: { ...state.registerConfig, addressBase }
    }))
    const column = columnOf(renderHook(() => useRegisterGridColumns()).result.current, 'id')

    expect(column.headerName).toBe(name)
    expect(valueAt(column, unread)).toBe(shown)
  })
})

describe('the columns the View menu takes away', () => {
  const FIELDS: Record<string, string> = { binary: 'bin', write: 'actions' }
  const everyChoice = RegisterTypeSchema.options.flatMap((type) =>
    CLIENT_COLUMNS[type].map((column) => [type, column] as const)
  )

  it.each(everyChoice)('of %s: %s goes alone, and for that type alone', (type, column) => {
    const field = FIELDS[column] ?? column
    const before = show(type).map((one) => one.field)
    expect(before).toContain(field)

    act(() => useLayoutZustand.getState().setClientColumn(type, column, false))

    expect(show(type).map((one) => one.field)).toEqual(before.filter((one) => one !== field))
    const other: RegisterType =
      type === 'holding_registers' ? 'input_registers' : 'holding_registers'
    expect(show(other)).toHaveLength(other === 'holding_registers' ? 9 : 8)
  })
})

describe('a filter on a column', () => {
  const passes = (field: string, operator: string, row: GridRow): boolean => {
    const column = columnOf(show('holding_registers'), field)
    const found = column.filterOperators?.find(({ value }) => value === operator)
    if (!found) throw new Error(`${field} has no operator ${operator}`)
    const apply = found.getApplyFilterFn({ field, operator, value: 'nothing' }, column as never)
    if (!apply) throw new Error('the filter does not apply')
    return apply(valueAt(column, row) as never, row, column as never, undefined as never)
  }

  it.each([
    ['comment', 'contains'],
    ['dataType', 'is'],
    ['value', 'isNotEmpty']
  ])('of %s keeps the headers and takes the point', (field, operator) => {
    expect(passes(field, operator, header)).toBe(true)
    expect(passes(field, operator, unread)).toBe(false)
  })
})
