// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyReadGroups, emptyRegisterMapping, type RegisterMapValue } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { useLayoutZustand } = await import('@renderer/context/layout.zustand')
const { useValueInputZustand } = await import('../writeModal.zustand')
const { default: WriteModal } = await import('../WriteModal')

const write = vi.fn()
const onClose = vi.fn()

const show = (point: RegisterMapValue | undefined, { showRaw = false } = {}): void => {
  useClientZustand.setState((state) => ({
    registerConfig: { ...state.registerConfig, type: 'holding_registers', addressBase: '1' },
    registerMapping: { ...emptyRegisterMapping(), holding_registers: { 40: point } },
    readGroups: {
      ...emptyReadGroups(),
      holding_registers: [
        { id: 'a', name: 'First', address: 40, length: 2, byteOrder: 'ABCD' },
        { id: 'b', name: 'Meter B', address: 40, length: 2, byteOrder: 'CDAB' }
      ]
    }
  }))
  useLayoutZustand.setState({ showClientRawValues: showRaw })
  render(<WriteModal groupId="b" address={40} byteOrder="CDAB" onClose={onClose} />)
}

const field = (): HTMLElement => screen.getByRole('textbox')

const type = async (value: string): Promise<void> => {
  const user = userEvent.setup()
  await user.clear(field())
  if (value) await user.type(field(), value)
}

// The click is delivered whatever the button says about itself, so a test can
// assert that nothing went out.
const press = (testId: string): Promise<void> =>
  userEvent.setup({ pointerEventsCheck: 0 }).click(screen.getByTestId(testId))

beforeEach(() => {
  vi.clearAllMocks()
  write.mockResolvedValue({ written: true })
  window.api = { write } as never
  useDataZustand.setState({ writeResults: {} })
  useValueInputZustand.getState().resetValue()
})

describe('a write from a row', () => {
  it('goes out in the byte order of its group, as the dialog shows it', async () => {
    show({ dataType: 'float' })
    await type('1.0')

    expect(screen.getByTestId('write-register-byte-order')).toHaveTextContent('CDAB')
    expect(screen.getByRole('dialog')).toHaveTextContent('from Meter B')
    expect(screen.getByTestId('write-register-hex')).toHaveTextContent('0000 3F80')
    expect(screen.getByRole('dialog')).toHaveTextContent('in registers 41 to 42')
    await press('write-fc16-btn')

    expect(write).toHaveBeenCalledExactlyOnceWith({
      address: 40,
      type: 'holding_registers',
      dataType: 'float',
      value: 1,
      single: false,
      byteOrder: 'CDAB'
    })
  })

  it('says how it went in the header of its group, and closes', async () => {
    write.mockResolvedValue({ written: true, error: 'x' })
    show({ dataType: 'int16' })
    await type('7')
    await press('write-fc6-btn')

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ value: 7, single: true }))
    await vi.waitFor(() =>
      expect(useDataZustand.getState().writeResults).toMatchObject({
        b: { ok: false, message: 'Write 41 = 7 failed: x' }
      })
    )
    expect(onClose).toHaveBeenCalledOnce()
    expect(useValueInputZustand.getState().value).toBe('0')
  })

  it('is not an FC6 for a type two registers wide', () => {
    show({ dataType: 'int32' })

    expect(screen.getByTestId('write-fc6-btn')).toBeDisabled()
    expect(screen.getByTestId('write-fc16-btn')).toBeEnabled()
  })

  // `Number('')` is 0, so a write that goes out at all writes a zero the user
  // never typed.
  it('sends nothing while the field is empty, and does after', async () => {
    show({ dataType: 'int16' })
    await type('')
    await press('write-fc6-btn')
    await press('write-fc16-btn')
    expect(write).not.toHaveBeenCalled()

    await type('12')
    await press('write-fc16-btn')
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ value: 12 }))
  })

  // The mask hands it over on the way to a negative number.
  it('has nothing to send while the field holds a lone minus', async () => {
    show({ dataType: 'int16' })
    await type('-')

    expect(screen.getByTestId('write-fc6-btn')).toBeDisabled()
    expect(screen.getByTestId('write-fc16-btn')).toBeDisabled()
    expect(screen.queryByTestId('write-register-hex')).not.toBeInTheDocument()
  })
})

describe('the value of a scaled point', () => {
  const tenths: RegisterMapValue = { dataType: 'int32', scalingFactor: 0.1, comment: 'Q setpoint' }

  it('is typed as the grid shows it, and goes out raw', async () => {
    show(tenths)
    await type('-25.0')

    expect(screen.getByTestId('write-register-scaling')).toHaveTextContent(
      'Q setpoint · int32 · scaling 0.1'
    )
    expect(screen.getByTestId('write-register-raw')).toHaveTextContent('-250')
    expect(screen.getByTestId('write-register-hex')).toHaveTextContent('FF06 FFFF')
    await press('write-fc16-btn')

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ value: -250 }))
  })

  it('shows what a rounding makes of it before the write', async () => {
    show(tenths)
    await type('2.57')

    expect(screen.getByTestId('write-register-raw')).toHaveTextContent('26')
    expect(screen.getByTestId('write-register-engineering')).toHaveTextContent('2.6')
  })

  it('is refused with the reason where the type cannot hold its raw value', async () => {
    show({ dataType: 'int16', scalingFactor: 0.1 })
    await type('4000')

    expect(screen.getByTestId('write-register-problem')).toHaveTextContent('The raw value is 40000')
    await press('write-fc6-btn')
    await press('write-fc16-btn')
    expect(write).not.toHaveBeenCalled()
  })

  it('is typed raw while the View menu shows raw values', async () => {
    show(tenths, { showRaw: true })
    expect(screen.getByLabelText('Raw value')).toBe(field())
    await type('-250')

    expect(screen.getByTestId('write-register-engineering')).toHaveTextContent('-25')
    await press('write-fc16-btn')

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ value: -250 }))
  })

  it('is typed raw, and says so, where the scaling has no inverse', async () => {
    show({ dataType: 'int32', scalingFactor: 0 })
    expect(screen.getByTestId('write-register-no-inverse')).toBeInTheDocument()
    expect(screen.getByLabelText('Raw value')).toBe(field())
    await type('7')
    await press('write-fc16-btn')

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ value: 7 }))
  })

  it('is one number, shown once, for a point without a scaling', async () => {
    show({ dataType: 'int32' })
    await type('-25')

    expect(screen.queryByTestId('write-register-raw')).not.toBeInTheDocument()
    await press('write-fc16-btn')
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ value: -25 }))
  })
})
