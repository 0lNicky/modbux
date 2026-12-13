// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
/* eslint-disable @typescript-eslint/explicit-function-return-type */
//
// A toggle writes the whole word, and sixteen circles a click apart are sixteen
// writes. Main refuses a write while one is in flight and says so in a
// snackbar, so the circles stop taking a click for that stretch instead.
import { describe, it, expect, beforeEach, vi } from 'vitest'

// The client store registers IPC listeners and calls main at import time.
await vi.hoisted(async () => {
  ;(globalThis as { window?: unknown }).window ??= globalThis
  const { stubRenderer } = await import('@renderer/context/__tests__/stubRenderer')
  stubRenderer()
})

import { fireEvent, render, screen } from '@testing-library/react'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { ApiCall, recordApiCalls } from '@renderer/context/__tests__/stubRenderer'
import { ClientState, defaultClientState } from '@shared'
import BitMapDetailPanel from '../BitMapDetailPanel'

const calls: ApiCall[] = []

const renderPanel = (
  clientState: Partial<ClientState>,
  { word }: { word: number | undefined } = { word: 0b1 }
): void => {
  useDataZustand.setState({
    clientState: { ...defaultClientState, connectState: 'connected', ...clientState }
  })
  useClientZustand.setState({
    ready: true,
    registerConfig: { ...useClientZustand.getState().registerConfig, type: 'holding_registers' }
  } as never)
  render(<BitMapDetailPanel address={0} byteOrder="BADC" word={word} />)
}

beforeEach(() => {
  calls.length = 0
  recordApiCalls(calls)
})

describe('the bit a toggle writes', () => {
  it('goes to main while the client is idle', () => {
    renderPanel({})

    fireEvent.click(screen.getByTestId('bit-circle-3'))

    expect(calls).toEqual([
      {
        method: 'write',
        payload: {
          address: 0,
          dataType: 'uint16',
          type: 'holding_registers',
          value: 9,
          single: true,
          byteOrder: 'BADC'
        }
      }
    ])
  })

  // The word goes out whole, so without it the other fifteen bits would be zero.
  it('goes nowhere while the word is unknown', () => {
    renderPanel({}, { word: undefined })

    fireEvent.click(screen.getByTestId('bit-circle-3'))

    expect(calls).toEqual([])
  })

  it('goes nowhere while a write is in flight', () => {
    renderPanel({ writing: true })

    fireEvent.click(screen.getByTestId('bit-circle-3'))

    expect(calls).toEqual([])
  })

  it('goes nowhere while a poll runs', () => {
    renderPanel({ polling: true })

    fireEvent.click(screen.getByTestId('bit-circle-3'))

    expect(calls).toEqual([])
  })
})
