// @vitest-environment happy-dom
//
// A scan sends one message per chunk and the grid draws the whole list again on
// each one, so the rows are collected and written on a timer. What that timer
// is holding has to go when the grid is replaced or a scan starts again.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { defaultClientState, emptyReadGroups, getDummyRegisterData } from '@shared'
import { fireEvent, stubRenderer } from './stubRenderer'

const SCAN_FLUSH_MS = 100

const rows = (addresses: number[]): unknown[] => addresses.map(getDummyRegisterData)

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  localStorage.clear()
  stubRenderer()
})

afterEach(() => {
  vi.useRealTimers()
})

/** The store, with the client told whether a scan is running. */
const loaded = async (
  scanningRegisters: boolean
): Promise<{
  addresses: () => number[]
  dropPendingScanRows: () => void
}> => {
  const { useDataZustand, dropPendingScanRows } = await import('../data.zustand')
  useDataZustand.setState({ clientState: { ...defaultClientState, scanningRegisters } })

  return {
    addresses: () => useDataZustand.getState().registerData.map((row) => row.id),
    dropPendingScanRows
  }
}

describe('rows a scan finds', () => {
  it('reach the grid in one write per flush', async () => {
    const { addresses } = await loaded(true)

    fireEvent('register_data', rows([0, 1]))
    fireEvent('register_data', rows([2]))
    expect(addresses()).toEqual([])

    vi.advanceTimersByTime(SCAN_FLUSH_MS)

    expect(addresses()).toEqual([0, 1, 2])
  })

  it('are dropped when the scan is asked to forget them', async () => {
    const { addresses, dropPendingScanRows } = await loaded(true)
    fireEvent('register_data', rows([0, 1]))

    dropPendingScanRows()
    vi.advanceTimersByTime(SCAN_FLUSH_MS)

    expect(addresses()).toEqual([])
  })
})

// Main sends the rows of the chunk in flight before the state that says the
// scan ended, and the button reads that state.
describe('rows a scan found when it ends', () => {
  it('reach the grid with the state that ends it', async () => {
    const { addresses } = await loaded(true)
    fireEvent('register_data', rows([0, 1]))

    fireEvent('client_state', { ...defaultClientState, scanningRegisters: false })

    expect(addresses()).toEqual([0, 1])
    vi.advanceTimersByTime(SCAN_FLUSH_MS)
    expect(addresses()).toEqual([0, 1])
  })

  it('wait for the flush while a state says the scan still runs', async () => {
    const { addresses } = await loaded(true)
    fireEvent('register_data', rows([0, 1]))

    fireEvent('client_state', { ...defaultClientState, scanningRegisters: true })

    expect(addresses()).toEqual([])
    vi.advanceTimersByTime(SCAN_FLUSH_MS)
    expect(addresses()).toEqual([0, 1])
  })
})

// A read replaces the grid, so anything a scan left waiting answers a question
// nobody is asking any more.
describe('a read group that comes back with rows of a scan waiting', () => {
  it('takes them with it', async () => {
    const { addresses } = await loaded(true)
    const { useClientZustand } = await import('../client.zustand')
    await useClientZustand.getState().setReadGroups({
      ...emptyReadGroups(),
      holding_registers: [{ id: 'a', name: 'a', address: 7, length: 1, byteOrder: 'ABCD' }]
    })
    fireEvent('register_data', rows([0, 1]))

    fireEvent('read_group_result', {
      groupId: 'a',
      type: 'holding_registers',
      status: { outcome: 'ok', attemptedAt: 1, durationMs: 1, consecutiveFailures: 0 },
      rows: rows([7])
    })
    vi.advanceTimersByTime(SCAN_FLUSH_MS)

    expect(addresses()).toEqual([7])
  })
})
