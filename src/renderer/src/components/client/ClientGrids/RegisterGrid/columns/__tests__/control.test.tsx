// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  defaultClientState,
  emptyReadGroups,
  emptyRegisterMapping,
  getDummyRegisterData,
  type ClientState
} from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'
import type { GridPointRow } from '../../gridRows'

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { controlColumn } = await import('../control')

const write = vi.fn()

const show = (
  { bit, groupId = 'b' }: { bit?: boolean; groupId?: string } = {},
  clientState: Partial<ClientState> = { connectState: 'connected' }
): ReturnType<typeof render> => {
  useDataZustand.setState({ clientState: { ...defaultClientState, ...clientState } })
  const row: GridPointRow = {
    kind: 'point',
    id: `${groupId}:5`,
    groupId,
    address: 5,
    byteOrder: undefined,
    data: bit === undefined ? undefined : { ...getDummyRegisterData(5), bit }
  }
  return render(<>{controlColumn.renderCell?.({ row } as never) as ReactNode}</>)
}

const press = (testId: string): Promise<void> => userEvent.setup().click(screen.getByTestId(testId))

beforeEach(() => {
  vi.clearAllMocks()
  write.mockResolvedValue({ written: true })
  window.api = { write } as never
  useDataZustand.setState({ writeResults: {} })
  useClientZustand.setState((state) => ({
    connectionConfig: { ...state.connectionConfig, unitId: 7 },
    registerConfig: { ...state.registerConfig, type: 'coils', addressBase: '1' },
    registerMapping: { ...emptyRegisterMapping(), coils: { 5: { comment: 'CB2 close' } } },
    readGroups: {
      ...emptyReadGroups(),
      coils: [
        { id: 'a', name: 'Field DO', address: 0, length: 10 },
        { id: 'b', name: 'Breakers', address: 5, length: 2 }
      ]
    }
  }))
})

describe('ON and OFF of a coil', () => {
  it.each([
    ['nobody read', undefined, 'false', 'false'],
    ['that is 1', true, 'true', 'false'],
    ['that is 0', false, 'false', 'true']
  ])('mark the state of one %s', (_name, bit, on, off) => {
    show({ bit })

    expect(screen.getByTestId('coil-on-5')).toHaveAttribute('data-active', on)
    expect(screen.getByTestId('coil-off-5')).toHaveAttribute('data-active', off)
  })

  it.each([
    ['coil-on-5', true, 'ON'],
    ['coil-off-5', false, 'OFF']
  ])('write one coil for %s, once it is confirmed', async (testId, on, name) => {
    show()
    await press(testId)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(`Write coil 6 = ${name}?`)
    expect(dialog).toHaveTextContent('Breakers · CB2 close · FC5 · unit 7')
    expect(write).not.toHaveBeenCalled()
    await press('coil-confirm-btn')

    expect(write).toHaveBeenCalledExactlyOnceWith({
      address: 5,
      type: 'coils',
      value: [on],
      single: true
    })
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useDataZustand.getState().writeResults).toMatchObject({
      b: { ok: true, message: `Write 6 = ${name} OK` }
    })
  })

  it('write nothing after a cancel', async () => {
    show()
    await press('coil-on-5')
    await press('coil-cancel-btn')

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(write).not.toHaveBeenCalled()
  })

  it('take a press during a poll, and none without a connection', () => {
    const { unmount } = show({}, { connectState: 'connected', polling: true })
    expect(screen.getByTestId('coil-on-5')).toBeEnabled()
    unmount()

    show({}, { connectState: 'disconnected' })
    expect(screen.getByTestId('coil-on-5')).toBeDisabled()
    expect(screen.getByTestId('coil-off-5')).toBeDisabled()
  })

  it('are not on a row a scan found', () => {
    const { container } = show({ bit: true, groupId: 'scan' })

    expect(container).toBeEmptyDOMElement()
  })
})
