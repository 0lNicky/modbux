// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  defaultClientState,
  emptyReadGroups,
  RegisterTypeSchema,
  type ReadGroup,
  type ReadGroupOutcome,
  type ReadGroupStatus
} from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }))

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { default: TypeTabs } = await import('../TypeTabs')

const status = (outcome: ReadGroupOutcome): ReadGroupStatus => ({
  outcome,
  attemptedAt: 1,
  durationMs: 1,
  consecutiveFailures: 0
})

/** Coil groups that stand at these outcomes, `unread` for one with no status. */
const show = (
  outcomes: readonly (ReadGroupOutcome | 'unread')[],
  rest: Partial<ReadGroup> = {}
): void => {
  useClientZustand.setState({
    readGroups: {
      ...emptyReadGroups(),
      coils: outcomes.map((_, i) => ({
        id: `g${i}`,
        name: '',
        address: i,
        length: 1,
        ...rest
      }))
    }
  })
  useDataZustand.setState({
    groupStatuses: Object.fromEntries(
      outcomes.flatMap((outcome, i) =>
        outcome === 'unread' ? [] : [[`g${i}`, status(outcome)] as const]
      )
    )
  })
  render(<TypeTabs />)
}

/** The marks the coil tab shows, with the count each one carries. */
const marks = (): Record<string, string> =>
  Object.fromEntries(
    ['ok', 'exception', 'timeout', 'unread'].flatMap((mark) => {
      const badge = screen.queryByTestId(`type-tab-coils-${mark}`)
      return badge ? [[mark, badge.textContent ?? '']] : []
    })
  )

beforeEach(() => {
  useClientZustand.setState((state) => ({
    ready: true,
    registerConfig: { ...state.registerConfig, type: 'coils' }
  }))
  useDataZustand.setState({ clientState: { ...defaultClientState } })
})

describe('the marks on a tab', () => {
  it.each<[string, (ReadGroupOutcome | 'unread')[], Record<string, string>]>([
    [
      'both failures side by side',
      ['exception', 'timeout', 'exception', 'ok'],
      { exception: '2', timeout: '1' }
    ],
    ['an error with the exceptions', ['error', 'exception'], { exception: '2' }],
    ['every group read', ['ok', 'ok'], { ok: '2' }],
    ['some groups unread and none failed', ['ok', 'unread', 'ok'], { unread: '1' }],
    ['a failure over a group not read', ['unread', 'timeout'], { timeout: '1' }],
    ['no group', [], {}]
  ])('say %s', (_what, outcomes, expected) => {
    show(outcomes)
    expect(marks()).toEqual(expected)
  })

  it('count the hidden groups', () => {
    show(['timeout', 'timeout'], { hidden: true })
    expect(marks()).toEqual({ timeout: '2' })
  })
})

describe('the tabs', () => {
  it('are there for every type in the order they are read, and a press changes the type', async () => {
    show([])
    expect(screen.getAllByRole('tab').map(({ textContent }) => textContent)).toEqual([
      'Coils',
      'Discrete Inputs',
      'Input Registers',
      'Holding Registers'
    ])

    await userEvent.setup().click(screen.getByTestId('type-tab-input_registers'))

    await waitFor(() =>
      expect(useClientZustand.getState().registerConfig.type).toBe('input_registers')
    )
    expect(screen.getByTestId('type-tab-input_registers')).toHaveAttribute('aria-selected', 'true')
  })

  // The rows a scan finds go into the grid of whichever type is on screen.
  it('are off while a register scan runs', () => {
    useDataZustand.setState({
      clientState: { ...defaultClientState, connectState: 'connected', scanningRegisters: true }
    })
    show([])

    for (const type of RegisterTypeSchema.options) {
      expect(screen.getByTestId(`type-tab-${type}`)).toBeDisabled()
    }
  })

  it('are there to press when no scan runs', () => {
    show([])
    expect(screen.getByTestId('type-tab-holding_registers')).toBeEnabled()
  })
})
