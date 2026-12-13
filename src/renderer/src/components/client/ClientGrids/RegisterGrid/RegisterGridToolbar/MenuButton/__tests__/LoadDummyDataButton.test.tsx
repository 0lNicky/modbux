// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Both stores call main and register listeners when they are imported.
vi.hoisted(() => {
  const w = window as unknown as { electron: unknown; api: unknown }
  w.electron = { ipcRenderer: { on: vi.fn(), send: vi.fn() } }
  w.api = { isServerWindow: true }
})

import { fireEvent, render, screen } from '@testing-library/react'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { defaultRegisterConfig, emptyReadGroups } from '@shared'
import LoadDummyDataButton from '../LoadDummyDataButton'

const loadedAddresses = (): number[] => {
  render(<LoadDummyDataButton setAnchor={() => {}} />)
  fireEvent.click(screen.getByTestId('load-dummy-data-btn'))
  return useDataZustand.getState().registerData.map(({ id }) => id)
}

beforeEach(() => {
  useDataZustand.setState({ registerData: [] })
  useClientZustand.setState({
    registerConfig: { ...defaultRegisterConfig, type: 'coils' },
    readGroups: {
      ...emptyReadGroups(),
      coils: [
        { id: 'a', name: 'a', address: 20, length: 2 },
        { id: 'b', name: 'b', address: 5, length: 3, hidden: true },
        { id: 'c', name: 'c', address: 0, length: 1 }
      ],
      holding_registers: [{ id: 'd', name: 'd', address: 90, length: 1, byteOrder: 'ABCD' }]
    }
  })
})

describe('the dummy rows', () => {
  it('cover the visible groups of the type on screen, in the order of the list', () => {
    expect(loadedAddresses()).toEqual([20, 21, 0])
  })
})
