// @vitest-environment happy-dom
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { describe, it, expect, beforeEach, vi } from 'vitest'

// The root store registers IPC listeners (window.electron.ipcRenderer) and runs
// init() (window.api.*) at import time. Stub both before the store is imported.
vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window ??= globalThis
  const w = window as unknown as { electron: unknown; api: unknown }
  w.electron = {
    ipcRenderer: { on: () => () => {}, send: () => {}, invoke: async () => undefined }
  }
  w.api = new Proxy({}, { get: () => () => Promise.resolve(undefined) })
})

import { render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { defaultClientState } from '@shared'
import RegisterConfig from '../RegisterConfig'

// The stub above answers `undefined` to every channel, `get_client_state`
// included, and `init` writes that answer into the store. The type select reads
// the client state, so it gets one here.
beforeEach(() => {
  useClientZustand.setState({ ready: true } as never)
  useDataZustand.setState({ clientState: { ...defaultClientState } })
})

// A scan reads the register type once for the chunk size one response carries,
// and again for every chunk. Changing it in between asks a device for 2000
// holding registers.
describe('RegisterConfig type select', () => {
  it('is off while a register scan runs', () => {
    useDataZustand.setState({
      clientState: { ...defaultClientState, connectState: 'connected', scanningRegisters: true }
    })

    render(<RegisterConfig />)

    expect(within(screen.getByTestId('reg-type-select')).getByRole('combobox')).toHaveAttribute(
      'aria-disabled',
      'true'
    )
  })

  it('is there to press when no scan runs', () => {
    render(<RegisterConfig />)

    expect(within(screen.getByTestId('reg-type-select')).getByRole('combobox')).not.toHaveAttribute(
      'aria-disabled'
    )
  })
})

// A read has two ceilings and the field held the wrong one. `LengthInput` was
// `Math.min(125, max)`, so what the caller passed could only lower it and a
// coil read stopped at 125 of the 2000 FC01 answers.
describe('RegisterConfig length field', () => {
  // The mask is what holds the ceiling, so the field is what this reads. An
  // emptied field stores 0 and renders it, and the digits land behind it, which
  // is why the number rather than the string.
  const typeLength = async (text: string): Promise<number> => {
    render(<RegisterConfig />)
    const input = within(screen.getByTestId('reg-length-input')).getByRole('textbox')
    const user = userEvent.setup()
    await user.clear(input)
    await user.type(input, text)
    return Number((input as HTMLInputElement).value)
  }

  it('takes 2000 bits of coils', async () => {
    useClientZustand.setState({
      registerConfig: { ...useClientZustand.getState().registerConfig, type: 'coils', address: 0 }
    } as never)

    expect(await typeLength('2000')).toBe(2000)
  })

  it('holds a register read at 125', async () => {
    useClientZustand.setState({
      registerConfig: {
        ...useClientZustand.getState().registerConfig,
        type: 'holding_registers',
        address: 0
      }
    } as never)

    expect(await typeLength('2000')).toBe(125)
  })

  // The other ceiling: how many registers are left from the address.
  it('holds a read near the end of the range to what is there', async () => {
    useClientZustand.setState({
      registerConfig: {
        ...useClientZustand.getState().registerConfig,
        type: 'coils',
        address: 65500
      }
    } as never)

    expect(await typeLength('2000')).toBe(36)
  })
})
