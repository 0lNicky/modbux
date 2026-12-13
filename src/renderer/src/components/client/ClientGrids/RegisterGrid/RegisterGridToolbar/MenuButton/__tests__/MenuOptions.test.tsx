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

import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import MenuConnectionOptions from '../MenuConnectionOptions'

// The connection options carry their own trailing divider, so a menu without
// them has no stray separator.

const seed = (partial: Parameters<typeof useClientZustand.setState>[0]): void => {
  useClientZustand.setState(partial as never)
}

beforeEach(() => {
  // The setter writes what main accepted, so a stub answering `undefined`
  // refuses every payload and the store never moves.
  window.api = { updateConnectionConfig: vi.fn(() => Promise.resolve(true)) } as never
  useClientZustand.setState({ ready: true } as never)
  useDataZustand.setState({
    clientState: {
      connectState: 'disconnected',
      polling: false,
      scanningUnitIds: false,
      scanningRegisters: false
    }
  } as never)
})

describe('MenuConnectionOptions', () => {
  it('renders the RTU-over-TCP checkbox with a trailing divider when TCP is selected', () => {
    seed({
      connectionConfig: { ...useClientZustand.getState().connectionConfig, protocol: 'ModbusTcp' }
    })

    const { container } = render(<MenuConnectionOptions />)

    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(container.querySelectorAll('hr')).toHaveLength(1)
  })

  it('checks the box when the protocol is RTU over TCP', () => {
    seed({
      connectionConfig: {
        ...useClientZustand.getState().connectionConfig,
        protocol: 'ModbusRtuOverTcp'
      }
    })

    render(<MenuConnectionOptions />)

    expect(screen.getByRole('checkbox')).toBeChecked()
  })

  it('renders nothing (no checkbox, no divider) for serial RTU', () => {
    seed({
      connectionConfig: { ...useClientZustand.getState().connectionConfig, protocol: 'ModbusRtu' }
    })

    const { container } = render(<MenuConnectionOptions />)

    expect(screen.queryByTestId('rtu-over-tcp-checkbox')).not.toBeInTheDocument()
    expect(container.querySelectorAll('hr')).toHaveLength(0)
  })

  it('toggles the protocol between TCP and RTU-over-TCP via the checkbox', async () => {
    seed({
      connectionConfig: { ...useClientZustand.getState().connectionConfig, protocol: 'ModbusTcp' }
    })

    render(<MenuConnectionOptions />)

    fireEvent.click(screen.getByTestId('rtu-over-tcp-checkbox'))
    await waitFor(() =>
      expect(useClientZustand.getState().connectionConfig.protocol).toBe('ModbusRtuOverTcp')
    )
    expect(window.api.updateConnectionConfig).toHaveBeenCalledWith({ protocol: 'ModbusRtuOverTcp' })

    fireEvent.click(screen.getByTestId('rtu-over-tcp-checkbox'))
    await waitFor(() =>
      expect(useClientZustand.getState().connectionConfig.protocol).toBe('ModbusTcp')
    )
  })

  it('disables the checkbox while not disconnected', () => {
    seed({
      connectionConfig: { ...useClientZustand.getState().connectionConfig, protocol: 'ModbusTcp' }
    })
    useDataZustand.setState({
      clientState: {
        connectState: 'connected',
        polling: false,
        scanningUnitIds: false,
        scanningRegisters: false
      }
    } as never)

    render(<MenuConnectionOptions />)

    expect(screen.getByRole('checkbox')).toBeDisabled()
  })
})

describe('the seconds until a silent connection is marked', () => {
  const field = (): HTMLElement =>
    within(screen.getByTestId('stale-after-input')).getByRole('textbox')
  const seedProtocol = (protocol: string): void =>
    seed({
      connectionConfig: { ...useClientZustand.getState().connectionConfig, protocol }
    } as never)

  beforeEach(() => useLayoutZustand.setState({ staleAfterSeconds: 10 }))

  it('can be set, while connected too', async () => {
    seedProtocol('ModbusTcp')
    useDataZustand.setState({ clientState: { connectState: 'connected' } } as never)
    render(<MenuConnectionOptions />)
    expect(field()).toHaveValue('10')

    const user = userEvent.setup()
    await user.clear(field())
    await user.type(field(), '25')

    expect(useLayoutZustand.getState().staleAfterSeconds).toBe(25)
  })

  it('go back to the last number when the field is left empty', async () => {
    seedProtocol('ModbusTcp')
    render(<MenuConnectionOptions />)

    const user = userEvent.setup()
    await user.clear(field())
    expect(field()).toHaveValue('')
    await user.tab()

    expect(field()).toHaveValue('10')
    expect(useLayoutZustand.getState().staleAfterSeconds).toBe(10)
  })

  it('are not asked on a serial line, which has no indicator', () => {
    seedProtocol('ModbusRtu')
    render(<MenuConnectionOptions />)
    expect(screen.queryByTestId('stale-after-input')).not.toBeInTheDocument()
  })
})
