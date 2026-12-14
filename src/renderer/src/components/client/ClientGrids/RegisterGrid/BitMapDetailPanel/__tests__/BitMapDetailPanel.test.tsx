// @vitest-environment happy-dom
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { describe, it, expect, beforeEach, vi } from 'vitest'

// Both root stores register IPC listeners and run init() at import time.
vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window ??= globalThis
  const w = window as unknown as { electron: unknown; api: unknown }
  w.electron = {
    ipcRenderer: { on: () => () => {}, send: () => {}, invoke: async () => undefined }
  }
  w.api = new Proxy({}, { get: () => () => Promise.resolve(undefined) })
})

// The indicator itself draws a Paper, a TextField and a Popover per bit. What
// this file measures is how many of them React renders, so the real `meme`
// wraps a body that counts and draws nothing.
const { rendered } = vi.hoisted(() => ({ rendered: [] as number[] }))
vi.mock('../BitIndicator', async () => {
  const { meme } = await import('@renderer/components/shared/inputs/meme')
  return {
    default: meme(({ bitIndex }: { bitIndex: number }) => {
      rendered.push(bitIndex)
      return null
    })
  }
})

import { render } from '@testing-library/react'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { defaultClientState } from '@shared'
import BitMapDetailPanel from '../BitMapDetailPanel'

const panel = (word: number): JSX.Element => (
  <BitMapDetailPanel groupId="a" address={0} byteOrder="ABCD" word={word} />
)

beforeEach(() => {
  rendered.length = 0
  useDataZustand.setState({ clientState: { ...defaultClientState, connectState: 'connected' } })
  useClientZustand.setState({
    ready: true,
    registerConfig: { ...useClientZustand.getState().registerConfig, type: 'holding_registers' }
  } as never)
})

// `meme` is `memo` with `deepEqual`, which compares a function by identity. An
// arrow built in the panel's JSX is a new one every render, so all sixteen
// indicators redrew on every poll.
describe('BitMapDetailPanel and what a poll redraws', () => {
  it('draws every bit once on mount', () => {
    render(panel(0))

    expect(rendered.length).toBe(16)
  })

  it('redraws nothing when the word comes back the same', () => {
    const { rerender } = render(panel(0))
    rendered.length = 0

    rerender(panel(0))

    expect(rendered).toEqual([])
  })

  it('redraws the one bit that changed', () => {
    const { rerender } = render(panel(0))
    rendered.length = 0

    rerender(panel(0b100))

    expect(rendered).toEqual([2])
  })

  it('redraws every bit that changed and no other', () => {
    const { rerender } = render(panel(0))
    rendered.length = 0

    rerender(panel(0b1000000000000101))

    expect(rendered.sort((a, b) => a - b)).toEqual([0, 2, 15])
  })
})
