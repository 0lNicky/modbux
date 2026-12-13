// @vitest-environment happy-dom
//
// `setByteOrder` leaves rows that were decoded in the other word order, and
// puts that right by asking main to read. Main refuses a read while a poll,
// either scan or a read already in flight owns the port, and again while
// nothing is connected, and says so in a snackbar, so the setter may not ask in
// those states.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultClientState } from '@shared'
import type { ClientState, RegisterData } from '@shared'
import { ApiCall, recordApiCalls, stubRenderer } from './stubRenderer'

const calls: ApiCall[] = []

const methods = (): string[] => calls.map((call) => call.method)

const idle: ClientState = { ...defaultClientState, connectState: 'connected' }

const row: RegisterData = {
  id: 0,
  buffer: new Uint8Array([0, 0]),
  hex: '0000',
  words: undefined,
  bit: false,
  isScanned: false
}

/**
 * The stores, with the calls `init` makes at import time already dropped.
 *
 * `init` pushes both configs and the read groups. Every test here reads the
 * calls one later action makes.
 */
const load = async (): Promise<{
  useClientZustand: typeof import('../client.zustand').useClientZustand
  useDataZustand: typeof import('../data.zustand').useDataZustand
}> => {
  const { useClientZustand } = await import('../client.zustand')
  const { useDataZustand } = await import('../data.zustand')
  calls.length = 0
  return { useClientZustand, useDataZustand }
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  calls.length = 0
  stubRenderer()
  recordApiCalls(calls)
})

describe('the byte order, which reads through the same rule', () => {
  it('asks for a read when rows are on screen', async () => {
    const { useClientZustand, useDataZustand } = await load()
    useDataZustand.getState().setClientState(idle)
    useDataZustand.getState().setRegisterData([row])
    calls.length = 0

    await useClientZustand.getState().setByteOrder('CDAB')

    expect(methods()).toEqual(['updateRegisterConfig', 'read'])
  })

  it('asks for nothing on an empty grid', async () => {
    const { useClientZustand, useDataZustand } = await load()
    useDataZustand.getState().setClientState(idle)
    useDataZustand.getState().setRegisterData([])
    calls.length = 0

    await useClientZustand.getState().setByteOrder('CDAB')

    expect(methods()).toEqual(['updateRegisterConfig'])
  })

  it('asks for nothing disconnected', async () => {
    const { useClientZustand, useDataZustand } = await load()
    useDataZustand.getState().setClientState({ ...idle, connectState: 'disconnected' })
    useDataZustand.getState().setRegisterData([row])
    calls.length = 0

    await useClientZustand.getState().setByteOrder('CDAB')

    expect(methods()).toEqual(['updateRegisterConfig'])
  })

  it('asks for nothing while polling', async () => {
    const { useClientZustand, useDataZustand } = await load()
    useDataZustand.getState().setClientState({ ...idle, polling: true })
    useDataZustand.getState().setRegisterData([row])
    calls.length = 0

    await useClientZustand.getState().setByteOrder('CDAB')

    expect(methods()).toEqual(['updateRegisterConfig'])
  })

  it('asks for nothing while a register scan runs', async () => {
    const { useClientZustand, useDataZustand } = await load()
    useDataZustand.getState().setClientState({ ...idle, scanningRegisters: true })
    useDataZustand.getState().setRegisterData([row])
    calls.length = 0

    await useClientZustand.getState().setByteOrder('CDAB')

    expect(methods()).toEqual(['updateRegisterConfig'])
  })

  it('asks for nothing while a unit id scan runs', async () => {
    const { useClientZustand, useDataZustand } = await load()
    useDataZustand.getState().setClientState({ ...idle, scanningUnitIds: true })
    useDataZustand.getState().setRegisterData([row])
    calls.length = 0

    await useClientZustand.getState().setByteOrder('CDAB')

    expect(methods()).toEqual(['updateRegisterConfig'])
  })

  it('asks for nothing while a read is in flight', async () => {
    const { useClientZustand, useDataZustand } = await load()
    useDataZustand.getState().setClientState({ ...idle, reading: true })
    useDataZustand.getState().setRegisterData([row])
    calls.length = 0

    await useClientZustand.getState().setByteOrder('CDAB')

    expect(methods()).toEqual(['updateRegisterConfig'])
  })

  it('asks for nothing while a write is in flight', async () => {
    const { useClientZustand, useDataZustand } = await load()
    useDataZustand.getState().setClientState({ ...idle, writing: true })
    useDataZustand.getState().setRegisterData([row])
    calls.length = 0

    await useClientZustand.getState().setByteOrder('CDAB')

    expect(methods()).toEqual(['updateRegisterConfig'])
  })
})
