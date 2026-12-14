// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { act, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  defaultClientState,
  getDummyRegisterData,
  MAX_WRITE_BITS,
  type ReadGroupStatus
} from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { coilsToWrite, rangeProblem, useWriteCoilsDialogZustand } =
  await import('../writeCoilsDialog.zustand')
const { default: WriteCoilsDialog } = await import('../WriteCoilsDialog')

const write = vi.fn()

/** The dialog on a group from address 100, whose last read answered `bits`. */
const show = (
  length: number,
  bits?: boolean[],
  {
    outcome = 'ok',
    addressBase = '0'
  }: { outcome?: 'ok' | 'timeout'; addressBase?: '0' | '1' } = {}
): void => {
  const status: ReadGroupStatus = {
    outcome,
    attemptedAt: 1,
    durationMs: 1,
    consecutiveFailures: 0
  }
  useClientZustand.setState((state) => ({
    registerConfig: { ...state.registerConfig, addressBase }
  }))
  useDataZustand.setState({
    groupStatuses: bits ? { a: status } : {},
    groupRows: bits
      ? { a: bits.map((bit, index) => ({ ...getDummyRegisterData(100 + index), bit })) }
      : {}
  })
  useWriteCoilsDialogZustand.getState().openFor({ id: 'a', name: 'Alarms', address: 100, length })
  render(<WriteCoilsDialog />)
}

const press = (testId: string): Promise<void> =>
  userEvent.setup({ pointerEventsCheck: 0 }).click(screen.getByTestId(testId))

const fill = async (testId: string, value: string): Promise<void> => {
  const user = userEvent.setup()
  const input = within(screen.getByTestId(testId)).getByRole('textbox')
  await user.clear(input)
  if (value) await user.type(input, value)
}

const values = (): string =>
  screen
    .getAllByTestId(/^write-coils-cell-/)
    .map((cell) => cell.getAttribute('data-value'))
    .join('')

beforeEach(() => {
  vi.clearAllMocks()
  write.mockResolvedValue({ written: true })
  window.api = { write } as never
  useDataZustand.setState({
    clientState: { ...defaultClientState, connectState: 'connected' },
    writeResults: {}
  })
  useWriteCoilsDialogZustand.setState({ open: false })
})

describe('the coils the dialog opens with', () => {
  it('are what the group was read as, all of them in the range', async () => {
    show(4, [true, false, false, true])
    expect(values()).toBe('1001')
    expect(screen.queryByTestId('write-coils-unknown')).not.toBeInTheDocument()
    expect(screen.queryByTestId('write-coils-truncated')).not.toBeInTheDocument()

    await press('write-coils-cell-101')
    await press('write-coils-submit-btn')

    expect(write).toHaveBeenCalledExactlyOnceWith({
      type: 'coils',
      address: 100,
      value: [true, true, false, true],
      single: false
    })
    await vi.waitFor(() =>
      expect(useDataZustand.getState().writeResults).toMatchObject({
        a: { ok: true, message: 'Write 100 to 103 OK' }
      })
    )
    expect(useWriteCoilsDialogZustand.getState().open).toBe(false)
  })

  // The status alone says whether the rows are the last answer.
  it.each([
    ['was never read', undefined, 'ok'],
    ['failed', [true, true, true], 'timeout']
  ] as const)(
    'are unknown where the group %s, and go out once each is set',
    async (_name, bits, outcome) => {
      show(3, bits && [...bits], { outcome })
      expect(values()).toBe('???')
      expect(screen.getByTestId('write-coils-unknown')).toBeInTheDocument()
      expect(screen.getByTestId('write-coils-submit-btn')).toBeDisabled()

      await press('write-coils-cell-100')
      await press('write-coils-cell-101')
      expect(values()).toBe('11?')
      expect(screen.getByTestId('write-coils-submit-btn')).toBeDisabled()
      await press('write-coils-all-off-btn')
      await press('write-coils-submit-btn')

      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ address: 100, value: [false, false, false] })
      )
    }
  )

  it('come back with Reset', async () => {
    show(3, [true, false, true])
    await press('write-coils-all-on-btn')
    expect(values()).toBe('111')

    await press('write-coils-reset-btn')

    expect(values()).toBe('101')
  })

  it('stay as they are when a poll reads the group again', () => {
    show(2, [true, false])

    act(() =>
      useDataZustand.setState({
        groupRows: { a: [getDummyRegisterData(100), getDummyRegisterData(101)] }
      })
    )

    expect(values()).toBe('10')
  })
})

describe('the range', () => {
  it('is what one request writes of a group wider than that, and says so', () => {
    show(2000)

    expect(screen.getByTestId('write-coils-truncated')).toHaveTextContent('2000')
    const draft = useWriteCoilsDialogZustand.getState()
    expect([draft.from, draft.to]).toEqual(['100', String(100 + MAX_WRITE_BITS - 1)])
    expect(rangeProblem(draft)).toBeUndefined()
    expect(screen.getByTestId('write-coils-submit-btn')).toHaveTextContent(`${MAX_WRITE_BITS}`)
    expect(screen.getByTestId(`write-coils-cell-${99 + MAX_WRITE_BITS}`)).toBeEnabled()
    expect(screen.getByTestId(`write-coils-cell-${100 + MAX_WRITE_BITS}`)).toBeDisabled()
  })

  it('is all that goes out, and all that Set all reaches', async () => {
    show(5)
    await fill('write-coils-from-input', '101')
    await fill('write-coils-to-input', '102')
    await press('write-coils-all-on-btn')

    expect(values()).toBe('?11??')
    await press('write-coils-submit-btn')
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ address: 101, value: [true, true] })
    )
  })

  it('is written in the address base on screen', async () => {
    show(5, undefined, { addressBase: '1' })
    expect(useWriteCoilsDialogZustand.getState()).toMatchObject({ from: '101', to: '105' })
    await fill('write-coils-from-input', '105')
    await press('write-coils-all-on-btn')
    await press('write-coils-submit-btn')

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ address: 104, value: [true] }))
  })

  it.each([
    ['99', '104', 'The range has to stay within 100 to 104'],
    ['100', '105', 'The range has to stay within 100 to 104'],
    ['', '104', 'The range has to stay within 100 to 104'],
    ['100', '', 'The range has to stay within 100 to 104'],
    ['103', '102', 'From has to come before To']
  ])('from %j to %j is refused', async (from, to, problem) => {
    show(5, [true, true, true, true, true])
    act(() => useWriteCoilsDialogZustand.setState({ from, to }))

    expect(screen.getByTestId('write-coils-problem')).toHaveTextContent(problem)
    expect(screen.getByTestId('write-coils-submit-btn')).toBeDisabled()
  })

  it('is refused past what one request writes', () => {
    show(2000)
    const { setTo } = useWriteCoilsDialogZustand.getState()

    act(() => setTo(String(100 + MAX_WRITE_BITS)))

    expect(screen.getByTestId('write-coils-problem')).toHaveTextContent(`at most ${MAX_WRITE_BITS}`)
  })
})

it('cannot be sent without a connection', () => {
  show(2, [true, false])
  expect(coilsToWrite(useWriteCoilsDialogZustand.getState())).toEqual([true, false])
  expect(screen.getByTestId('write-coils-submit-btn')).toBeEnabled()

  act(() => useDataZustand.setState({ clientState: { ...defaultClientState } }))

  expect(screen.getByTestId('write-coils-submit-btn')).toBeDisabled()
})
