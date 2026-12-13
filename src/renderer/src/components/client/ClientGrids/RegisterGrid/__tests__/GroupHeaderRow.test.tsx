// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { act, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { defaultClientState, emptyReadGroups, type ReadGroup, type ReadGroupStatus } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { useWriteCoilsDialogZustand } =
  await import('@renderer/components/client/WriteCoilsDialog/writeCoilsDialog.zustand')
const { default: GroupHeaderRow } = await import('../GroupHeaderRow')

const group = (id: string, rest: Partial<ReadGroup> = {}): ReadGroup => ({
  id,
  name: `Meter ${id}`,
  address: 10,
  length: 5,
  byteOrder: 'CDAB',
  ...rest
})

const show = (groupId: string, status?: Partial<ReadGroupStatus>): ReturnType<typeof render> => {
  useDataZustand.setState({
    groupStatuses: status
      ? {
          [groupId]: {
            outcome: 'ok',
            attemptedAt: 1,
            durationMs: 45,
            consecutiveFailures: 0,
            ...status
          }
        }
      : {}
  })
  return render(
    <GroupHeaderRow
      groupId={groupId}
      rowId={`header:${groupId}`}
      index={0}
      rowHeight={28}
      columnsTotalWidth={500}
    />
  )
}

beforeEach(() => {
  useClientZustand.setState((state) => ({
    registerConfig: { ...state.registerConfig, type: 'holding_registers', addressBase: '1' },
    readGroups: {
      ...emptyReadGroups(),
      holding_registers: [group('a', { hidden: true }), group('b')]
    }
  }))
})

describe('the header of a group', () => {
  // `group-header-1` and `group-row-1` are the same group, hidden ones counted.
  it('carries its place in the list, its name, range and byte order', () => {
    show('b')

    const header = screen.getByTestId('group-header-1')
    expect(header).toHaveTextContent('Meter b')
    expect(header).toHaveTextContent('11 to 15 · 5 registers')
    expect(header).toHaveTextContent('CDAB')
    expect(header).toHaveAttribute('data-outcome', 'unread')
    expect(screen.getByTestId('group-header-status-1')).toHaveTextContent('Not read yet')
  })

  it.each<[Partial<ReadGroupStatus>, string]>([
    [{ outcome: 'exception', exceptionCode: 2, consecutiveFailures: 1 }, 'Exception 2'],
    [{ outcome: 'timeout', consecutiveFailures: 4 }, 'failed 4 times in a row'],
    [{ outcome: 'error', message: 'Port Not Open', consecutiveFailures: 1 }, 'Port Not Open']
  ])('says how the last read went for %j', (status, text) => {
    show('b', status)

    expect(screen.getByTestId('group-header-1')).toHaveAttribute('data-outcome', status.outcome)
    expect(screen.getByTestId('group-header-status-1')).toHaveTextContent(text)
  })

  it('is gone with its group', () => {
    const { container } = show('deleted')

    expect(container).toBeEmptyDOMElement()
  })
})

describe('writing from the header of a group', () => {
  const coils = (connectState: 'connected' | 'disconnected'): void => {
    useDataZustand.setState({ clientState: { ...defaultClientState, connectState } })
    useClientZustand.setState((state) => ({
      registerConfig: { ...state.registerConfig, type: 'coils' },
      readGroups: {
        ...emptyReadGroups(),
        coils: [group('a', { byteOrder: undefined }), group('b', { byteOrder: undefined })]
      }
    }))
  }

  it('opens the dialog on its own coils', async () => {
    coils('connected')
    show('b')

    await userEvent.setup().click(screen.getByTestId('group-header-write-multiple-1'))

    expect(useWriteCoilsDialogZustand.getState()).toMatchObject({
      open: true,
      group: { id: 'b', address: 10, length: 5 }
    })
  })

  it('is off without a connection, and not there for registers', () => {
    coils('disconnected')
    const { unmount } = show('b')
    expect(screen.getByTestId('group-header-write-multiple-1')).toBeDisabled()
    unmount()

    useClientZustand.setState((state) => ({
      registerConfig: { ...state.registerConfig, type: 'holding_registers' },
      readGroups: { ...emptyReadGroups(), holding_registers: [group('a')] }
    }))
    show('a')
    expect(screen.queryByTestId(/write-multiple/)).not.toBeInTheDocument()
  })

  it('leaves the result after the status, until it is dismissed', async () => {
    show('b', { outcome: 'timeout' })
    expect(screen.queryByTestId('group-write-result-1')).not.toBeInTheDocument()
    act(() => {
      useDataZustand.getState().setWriteResult('a', { ok: true, message: 'another group' })
      useDataZustand
        .getState()
        .setWriteResult('b', { ok: false, message: 'Write 12 = 3 failed: x' })
    })

    const result = screen.getByTestId('group-write-result-1')
    expect(result).toHaveTextContent('Write 12 = 3 failed: x')
    expect(result).toHaveAttribute('data-ok', 'false')
    expect(screen.getByTestId('group-header-1')).toHaveAttribute('data-outcome', 'timeout')
    await userEvent.setup().click(screen.getByTestId('group-write-result-dismiss-1'))

    expect(screen.queryByTestId('group-write-result-1')).not.toBeInTheDocument()
  })
})
