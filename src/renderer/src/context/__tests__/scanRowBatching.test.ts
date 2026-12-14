// @vitest-environment happy-dom
//
// A scan sends one message per chunk and the grid draws the whole list again on
// each one, so the rows are collected and written on a timer.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { defaultClientState, getDummyRegisterData } from '@shared'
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

/** A scan of holding registers that has found nothing yet. */
const loaded = async (): Promise<{ addresses: () => number[] | undefined }> => {
  const { useDataZustand } = await import('../data.zustand')
  fireEvent('scan_started', { type: 'holding_registers', range: [0, 99] })
  fireEvent('client_state', { ...defaultClientState, scanningRegisters: true })

  return {
    addresses: () =>
      useDataZustand.getState().scanGroups.holding_registers?.rows.map((row) => row.id)
  }
}

describe('rows a scan finds', () => {
  it('reach the grid in one write per flush', async () => {
    const { addresses } = await loaded()

    fireEvent('register_data', rows([0, 1]))
    fireEvent('register_data', rows([2]))
    expect(addresses()).toEqual([])

    vi.advanceTimersByTime(SCAN_FLUSH_MS)

    expect(addresses()).toEqual([0, 1, 2])
  })
})

// Main sends the rows of the chunk in flight before the state that says the
// scan ended, and the button reads that state.
describe('rows a scan found when it ends', () => {
  it('reach the grid with the state that ends it', async () => {
    const { addresses } = await loaded()
    fireEvent('register_data', rows([0, 1]))

    fireEvent('client_state', { ...defaultClientState, scanningRegisters: false })

    expect(addresses()).toEqual([0, 1])
    vi.advanceTimersByTime(SCAN_FLUSH_MS)
    expect(addresses()).toEqual([0, 1])
  })

  it('wait for the flush while a state says the scan still runs', async () => {
    const { addresses } = await loaded()
    fireEvent('register_data', rows([0, 1]))

    fireEvent('client_state', { ...defaultClientState, scanningRegisters: true })

    expect(addresses()).toEqual([])
    vi.advanceTimersByTime(SCAN_FLUSH_MS)
    expect(addresses()).toEqual([0, 1])
  })
})
