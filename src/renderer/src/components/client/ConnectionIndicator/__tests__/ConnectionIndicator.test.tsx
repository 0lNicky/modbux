// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultClientState, type ClientState, type ConnectionHealth, type Protocol } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }))

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { useLayoutZustand } = await import('@renderer/context/layout.zustand')
const { default: ConnectionIndicator } = await import('../ConnectionIndicator')

const NOW = 1_800_000_000_000

const show = (
  protocol: Protocol,
  connectState: ClientState['connectState'],
  health: Partial<ConnectionHealth> = {}
): void => {
  useClientZustand.setState((state) => ({
    connectionConfig: { ...state.connectionConfig, protocol }
  }))
  useDataZustand.setState({
    clientState: { ...defaultClientState, connectState },
    connectionHealth: { lastResponseAt: undefined, reconnectAttempt: 0, ...health }
  })
  render(<ConnectionIndicator />)
}

const indicator = (): HTMLElement => screen.getByTestId('connection-indicator')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  useLayoutZustand.setState({ staleAfterSeconds: 10 })
})

afterEach(() => {
  vi.useRealTimers()
})

it('is not there on a serial line', () => {
  show('ModbusRtu', 'connected', { lastResponseAt: NOW })
  expect(screen.queryByTestId('connection-indicator')).not.toBeInTheDocument()
})

describe('the state it shows', () => {
  it.each<[Protocol, ClientState['connectState'], Partial<ConnectionHealth>, string, string]>([
    [
      'ModbusTcp',
      'connected',
      { lastResponseAt: NOW - 4000 },
      'connected',
      'TCP connected · last reply 4 s ago'
    ],
    ['ModbusTcp', 'connected', {}, 'connected', 'TCP connected · no reply yet'],
    [
      'ModbusRtuOverTcp',
      'connected',
      { lastResponseAt: NOW - 12_000 },
      'stale',
      'TCP connected · no reply for 12 s'
    ],
    [
      'ModbusTcp',
      'connecting',
      { reconnectAttempt: 2 },
      'reconnecting',
      'TCP disconnected · reconnecting, attempt 2'
    ],
    ['ModbusTcp', 'connecting', {}, 'disconnected', 'TCP connecting'],
    ['ModbusTcp', 'disconnected', {}, 'disconnected', 'TCP disconnected']
  ])('%s %s with %j is %s', (protocol, connectState, health, state, text) => {
    show(protocol, connectState, health)

    expect(indicator()).toHaveAttribute('data-state', state)
    expect(indicator().textContent).toBe(text)
  })
})

describe('the clock behind it', () => {
  it('counts the silence and turns stale with no event from main', () => {
    show('ModbusTcp', 'connected', { lastResponseAt: NOW })

    act(() => vi.advanceTimersByTime(3000))
    expect(indicator()).toHaveTextContent('last reply 3 s ago')

    act(() => vi.advanceTimersByTime(7000))
    expect(indicator()).toHaveAttribute('data-state', 'stale')

    act(() => vi.advanceTimersByTime(1000))
    expect(indicator()).toHaveTextContent('no reply for 11 s')
  })

  it('takes the threshold the user set', () => {
    useLayoutZustand.setState({ staleAfterSeconds: 30 })
    show('ModbusTcp', 'connected', { lastResponseAt: NOW - 29_000 })
    expect(indicator()).toHaveAttribute('data-state', 'connected')

    act(() => vi.advanceTimersByTime(1000))
    expect(indicator()).toHaveAttribute('data-state', 'stale')
  })

  it('runs while a connection stands and at no other time', () => {
    show('ModbusTcp', 'disconnected')
    expect(vi.getTimerCount()).toBe(0)

    act(() =>
      useDataZustand.setState({
        clientState: { ...defaultClientState, connectState: 'connected' }
      })
    )
    expect(vi.getTimerCount()).toBe(1)

    act(() => useDataZustand.setState({ clientState: { ...defaultClientState } }))
    expect(vi.getTimerCount()).toBe(0)
  })
})
