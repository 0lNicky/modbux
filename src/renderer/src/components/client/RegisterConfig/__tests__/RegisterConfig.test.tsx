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
