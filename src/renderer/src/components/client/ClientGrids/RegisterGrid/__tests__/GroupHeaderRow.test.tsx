// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { emptyReadGroups, type ReadGroup, type ReadGroupStatus } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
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
