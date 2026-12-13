// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { act, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { DateTime } from 'luxon'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  defaultClientState,
  emptyReadGroups,
  emptyRegisterMapping,
  type ReadGroup,
  type ReadGroupStatus
} from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

const { enqueueSnackbar } = vi.hoisted(() => ({ enqueueSnackbar: vi.fn() }))
vi.mock('notistack', () => ({ enqueueSnackbar }))

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { useLayoutZustand } = await import('@renderer/context/layout.zustand')
const { useReadGroupDialogZustand } = await import('../readGroupDialog.zustand')
const { useWriteCoilsDialogZustand } =
  await import('@renderer/components/client/WriteCoilsDialog/writeCoilsDialog.zustand')
const { default: ReadGroupList } = await import('../ReadGroupList')

const AT = new Date(2026, 11, 14, 12, 3, 5).getTime()

const coils = (id: string, address: number, rest: Partial<ReadGroup> = {}): ReadGroup => ({
  id,
  name: id,
  address,
  length: 2,
  ...rest
})

const status = (rest: Partial<ReadGroupStatus>): ReadGroupStatus => ({
  outcome: 'ok',
  attemptedAt: AT,
  durationMs: 45,
  consecutiveFailures: 0,
  ...rest
})

const show = (
  groups: ReadGroup[],
  groupStatuses: Record<string, ReadGroupStatus> = {}
): ReturnType<typeof render> => {
  useClientZustand.setState({ readGroups: { ...emptyReadGroups(), coils: groups } })
  useDataZustand.setState({ groupStatuses })
  return render(<ReadGroupList />)
}

const press = (testId: string): Promise<void> => userEvent.setup().click(screen.getByTestId(testId))
const shown = (): ReadGroup[] => useClientZustand.getState().readGroups.coils

beforeEach(() => {
  useClientZustand.setState((state) => ({
    ready: true,
    registerMapping: emptyRegisterMapping(),
    registerConfig: { ...state.registerConfig, type: 'coils', addressBase: '0' }
  }))
  useDataZustand.setState({ clientState: { ...defaultClientState }, groupStatuses: {} })
  useLayoutZustand.setState({ groupListCollapsed: false, scrollToGroupId: undefined })
  useReadGroupDialogZustand.setState({ open: false })
})

describe('a press on a group', () => {
  it('shows a hidden one first and then scrolls to it', async () => {
    show([coils('a', 0, { hidden: true })])
    const order: string[] = []
    const { setReadGroupHidden } = useClientZustand.getState()
    const { requestScrollToGroup } = useLayoutZustand.getState()
    useClientZustand.setState({
      setReadGroupHidden: async (...args) => {
        const taken = await setReadGroupHidden(...args)
        order.push(`hidden ${args.join(' ')}`)
        return taken
      }
    })
    useLayoutZustand.setState({
      requestScrollToGroup: (id) => {
        order.push(`scroll ${id}`)
        requestScrollToGroup(id)
      }
    })

    await press('group-row-0')

    await waitFor(() => expect(useLayoutZustand.getState().scrollToGroupId).toBe('a'))
    expect(order).toEqual(['hidden coils a false', 'scroll a'])
    expect(shown()[0]?.hidden).toBe(false)
    useClientZustand.setState({ setReadGroupHidden })
    useLayoutZustand.setState({ requestScrollToGroup })
  })

  it('scrolls to a visible one and leaves it as it is', async () => {
    show([coils('a', 0), coils('b', 5)])

    await press('group-row-1')

    expect(useLayoutZustand.getState().scrollToGroupId).toBe('b')
    expect(shown()).toEqual([coils('a', 0), coils('b', 5)])
  })

  it('does not scroll to one main keeps hidden', async () => {
    show([coils('a', 0, { hidden: true })])
    const answering = window.api
    window.api = { setReadGroups: () => Promise.resolve(undefined) } as never

    await press('group-row-0')
    window.api = answering

    expect(useLayoutZustand.getState().scrollToGroupId).toBeUndefined()
  })

  it('is not what a press on its buttons is', async () => {
    show([coils('a', 0), coils('b', 5)])

    await press('group-hide-0')
    await waitFor(() => expect(shown()[0]?.hidden).toBe(true))
    await press('group-edit-1')
    expect(useReadGroupDialogZustand.getState()).toMatchObject({ open: true, editingId: 'b' })
    useReadGroupDialogZustand.setState({ open: false })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await press('group-delete-1')
    await waitFor(() => expect(shown()).toHaveLength(1))

    expect(useLayoutZustand.getState().scrollToGroupId).toBeUndefined()
  })
})

describe('Write multiple', () => {
  beforeEach(() => {
    useWriteCoilsDialogZustand.setState({ open: false })
    useDataZustand.setState({
      clientState: { ...defaultClientState, connectState: 'connected' }
    })
  })

  it('opens the dialog on its group and does not press the row', async () => {
    show([coils('a', 0), coils('b', 5)])

    await press('group-write-multiple-1')

    expect(useWriteCoilsDialogZustand.getState()).toMatchObject({ open: true, group: { id: 'b' } })
    expect(useLayoutZustand.getState().scrollToGroupId).toBeUndefined()
  })

  it('is for coils, with a connection', () => {
    const { unmount } = show([coils('a', 0)])
    act(() => useDataZustand.setState({ clientState: { ...defaultClientState } }))
    expect(screen.getByTestId('group-write-multiple-0')).toBeDisabled()
    unmount()

    useClientZustand.setState((state) => ({
      registerConfig: { ...state.registerConfig, type: 'discrete_inputs' },
      readGroups: { ...emptyReadGroups(), discrete_inputs: [coils('a', 0)] }
    }))
    render(<ReadGroupList />)
    expect(screen.getByTestId('group-edit-0')).toBeInTheDocument()
    expect(screen.queryByTestId('group-write-multiple-0')).not.toBeInTheDocument()
  })
})

describe('what a group says', () => {
  const clock = (at: number): string => DateTime.fromMillis(at).toFormat('HH:mm:ss')

  it.each<[string, ReadGroupStatus | undefined, string, string]>([
    ['unread', undefined, 'unread', 'Not read yet'],
    ['read', status({ lastSuccessAt: AT }), 'ok', `45 ms · ${clock(AT)}`],
    [
      'answered with an exception once',
      status({ outcome: 'exception', exceptionCode: 11, consecutiveFailures: 1 }),
      'exception',
      'Exception 11'
    ],
    [
      'timed out in a row after it was read',
      status({
        outcome: 'timeout',
        durationMs: 5000,
        consecutiveFailures: 4,
        lastSuccessAt: AT - 60_000
      }),
      'timeout',
      `Timeout 5000 ms · failed 4 times in a row · last OK ${clock(AT - 60_000)}`
    ],
    [
      'failed some other way',
      status({ outcome: 'error', message: 'CRC error', consecutiveFailures: 1 }),
      'error',
      'CRC error'
    ]
  ])('says it was %s', (_what, held, outcome, text) => {
    show([coils('a', 0)], held && { a: held })

    expect(screen.getByTestId('group-row-0')).toHaveAttribute('data-outcome', outcome)
    expect(screen.getByTestId('group-status-0')).toHaveTextContent(text)
    expect(screen.getByTestId('group-status-0').textContent).toBe(text)
  })

  it('gives its range in the address base', () => {
    useClientZustand.setState((state) => ({
      registerConfig: { ...state.registerConfig, addressBase: '1' }
    }))
    show([coils('a', 4), coils('b', 9, { length: 1, hidden: true })])

    expect(screen.getByTestId('group-row-0')).toHaveTextContent('5 to 6 · 2 bits')
    expect(screen.getByTestId('group-row-1')).toHaveTextContent('10 · 1 bit · hidden')
  })

  it('names the byte order of a register group', () => {
    useClientZustand.setState((state) => ({
      registerConfig: { ...state.registerConfig, type: 'holding_registers' },
      readGroups: {
        ...emptyReadGroups(),
        holding_registers: [coils('a', 0, { byteOrder: 'DCBA' })]
      }
    }))
    render(<ReadGroupList />)

    expect(screen.getByTestId('group-row-0')).toHaveTextContent('DCBA')
    expect(screen.getByTestId('group-row-0')).toHaveTextContent('0 to 1 · 2 registers')
  })
})

describe('the buttons under the list', () => {
  it('hide the failed groups and show them all again', async () => {
    show([coils('a', 0), coils('b', 5)], {
      a: status({}),
      b: status({ outcome: 'timeout', consecutiveFailures: 1 })
    })
    expect(screen.queryByTestId('group-show-all-btn')).not.toBeInTheDocument()

    await press('group-hide-failed-btn')
    await waitFor(() => expect(shown().map(({ hidden }) => hidden ?? false)).toEqual([false, true]))

    expect(screen.getByTestId('group-show-all-btn')).toHaveTextContent('Show all (1)')
    expect(screen.getByTestId('group-hide-failed-btn')).toBeDisabled()
    await press('group-show-all-btn')
    await waitFor(() => expect(screen.queryByTestId('group-show-all-btn')).not.toBeInTheDocument())
  })

  it('open the dialog for a new group', async () => {
    show([coils('a', 0)])

    await press('group-add-btn')

    expect(useReadGroupDialogZustand.getState()).toMatchObject({
      open: true,
      type: 'coils',
      editingId: undefined
    })
  })
})

it('offers both ways to make a group when there is none', () => {
  show([])

  expect(screen.getByText('No coils groups yet')).toBeInTheDocument()
  expect(screen.getByTestId('group-add-btn')).toBeInTheDocument()
  expect(screen.getByTestId('group-auto-btn')).toBeInTheDocument()
  expect(screen.queryByTestId('group-hide-failed-btn')).not.toBeInTheDocument()
})

it('folds away and comes back', async () => {
  show([coils('a', 0)])

  await press('group-list-toggle')
  expect(screen.queryByTestId('group-list')).not.toBeInTheDocument()
  expect(useLayoutZustand.getState().groupListCollapsed).toBe(true)

  await press('group-list-toggle')
  expect(screen.getByTestId('group-list')).toBeInTheDocument()
})

// The grid toolbar goes quiet the same way: an edit draws the grid again, over
// the rows the scan is filling it with.
it('cannot be pressed while a register scan runs', () => {
  useDataZustand.setState({ clientState: { ...defaultClientState, scanningRegisters: true } })
  show([coils('a', 0)])

  expect(screen.getByTestId('group-list')).toHaveStyle({ pointerEvents: 'none' })
})

describe('grouping from the mapping', () => {
  const commented = {
    ...emptyRegisterMapping(),
    coils: { 40: { comment: 'CB1' }, 41: { comment: 'CB2' } }
  }

  it.each([
    ['group-auto-replace-btn', [[40, 2]]],
    [
      'group-auto-append-btn',
      [
        [0, 2],
        [40, 2]
      ]
    ]
  ])('asks first, and %s does what it says', async (button, ranges) => {
    useClientZustand.setState({ registerMapping: commented })
    show([coils('a', 0)])

    await press('group-auto-btn')
    expect(shown()).toEqual([coils('a', 0)])
    await press(button)

    await waitFor(() =>
      expect(shown().map(({ address, length }) => [address, length])).toEqual(ranges)
    )
    await waitFor(() => expect(screen.queryByTestId(button)).not.toBeInTheDocument())
  })

  // Replacing with nothing would delete every group.
  it('offers neither when the mapping has no point', async () => {
    show([coils('a', 0)])

    await press('group-auto-btn')

    expect(screen.getByTestId('group-auto-replace-btn')).toBeDisabled()
    expect(screen.getByTestId('group-auto-append-btn')).toBeDisabled()
  })
})
